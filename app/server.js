require('dotenv').config();
const path = require('path');
const express = require('express');
const { Pool, types } = require('pg');

// Возвращаем DATE как строку YYYY-MM-DD без сдвига часового пояса
types.setTypeParser(1082, (val) => val);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

const pool = new Pool({
  host: process.env.PGHOST || '127.0.0.1',
  port: Number(process.env.PGPORT) || 5432,
  database: process.env.PGDATABASE || 'library_db',
  user: process.env.PGUSER || 'postgres',
  password: process.env.PGPASSWORD || '',
});

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const CONSTRAINT_MESSAGES = {
  reader_card_number_key: 'Читательский билет с таким номером уже существует.',
  uq_reader_passport: 'Читатель с такими серией и номером паспорта уже зарегистрирован.',
  reader_phone_key: 'Читатель с таким номером телефона уже зарегистрирован.',
  reader_email_key: 'Читатель с таким e-mail уже зарегистрирован.',
  chk_reader_phone: 'Телефон должен быть в формате +7 XXX XXX-XX-XX.',
  chk_employee_phone: 'Телефон должен быть в формате +7 XXX XXX-XX-XX.',
  chk_reader_passport_series: 'Серия паспорта должна состоять из 4 цифр.',
  chk_reader_passport_number: 'Номер паспорта должен состоять из 6 цифр.',
  chk_employee_hire_age: 'Возраст сотрудника на дату найма должен быть не менее 18 лет.',
  book_isbn_key: 'Книга с таким ISBN уже есть в каталоге.',
  book_copy_inventory_number_key: 'Экземпляр с таким инвентарным номером уже существует.',
  uq_loan_active_copy: 'Этот экземпляр уже находится в активной выдаче.',
  uq_reservation_active_copy: 'Этот экземпляр уже забронирован.',
  chk_loan_renew_count: 'Превышен лимит продлений (допускается не более 2 раз).',
};

function handlePgError(res, err) {
  if (err && err.code === 'P0001') {
    return res.status(400).json({ error: err.message });
  }
  if (err && err.code === '23505') {
    const msg = CONSTRAINT_MESSAGES[err.constraint] || 'Нарушение уникальности данных.';
    return res.status(409).json({ error: msg });
  }
  if (err && err.code === '23514') {
    const msg = CONSTRAINT_MESSAGES[err.constraint] || `Некорректное значение поля (${err.constraint}).`;
    return res.status(400).json({ error: msg });
  }
  if (err && err.code === '23503') {
    return res.status(400).json({ error: 'Указана несуществующая связанная запись.' });
  }
  if (err && err.code === '22P02') {
    return res.status(400).json({ error: 'Неверный формат данных в запросе.' });
  }
  console.error(err);
  return res.status(500).json({ error: 'Внутренняя ошибка сервера.' });
}

// Обзор и статистика
app.get('/api/dashboard', async (_req, res) => {
  try {
    const [statsRes, activeLoansRes, genreStatsRes] = await Promise.all([
      pool.query(`
        SELECT
          (SELECT COUNT(*)::int FROM book) AS books_count,
          (SELECT COUNT(*)::int FROM book_copy WHERE status = 'available') AS available_copies,
          (SELECT COUNT(*)::int FROM book_copy WHERE status <> 'written_off') AS active_copies,
          (SELECT COUNT(*)::int FROM reader WHERE is_active = TRUE) AS active_readers,
          (SELECT COUNT(*)::int FROM loan WHERE status IN ('issued', 'overdue')) AS active_loans,
          (SELECT COUNT(*)::int FROM loan WHERE status = 'overdue' OR (status = 'issued' AND due_date < CURRENT_DATE)) AS overdue_loans,
          (SELECT COUNT(*)::int FROM reservation WHERE status = 'active') AS active_reservations,
          COALESCE((SELECT SUM(amount) FROM fine WHERE status = 'unpaid'), 0)::numeric(10,2) AS unpaid_fines_total
      `),
      pool.query(`
        SELECT
          l.loan_id,
          r.card_number,
          CONCAT_WS(' ', r.last_name, r.first_name, r.middle_name) AS reader_fio,
          bc.inventory_number,
          b.title AS book_title,
          l.issue_date,
          l.due_date,
          l.status,
          fn_calculate_overdue_fine(l.loan_id, CURRENT_DATE) AS estimated_fine
        FROM loan l
        JOIN reader r ON r.reader_id = l.reader_id
        JOIN book_copy bc ON bc.copy_id = l.copy_id
        JOIN book b ON b.book_id = bc.book_id
        WHERE l.status IN ('issued', 'overdue')
        ORDER BY l.due_date ASC
      `),
      pool.query(`
        SELECT g.name AS genre, g.bbk_code, COUNT(l.loan_id)::int AS loans_count
        FROM genre g
        LEFT JOIN book b ON b.genre_id = g.genre_id
        LEFT JOIN book_copy bc ON bc.book_id = b.book_id
        LEFT JOIN loan l ON l.copy_id = bc.copy_id
        GROUP BY g.genre_id, g.name, g.bbk_code
        ORDER BY loans_count DESC, g.name
      `),
    ]);

    res.json({
      stats: statsRes.rows[0],
      activeLoans: activeLoansRes.rows,
      genreStats: genreStatsRes.rows,
    });
  } catch (err) {
    handlePgError(res, err);
  }
});

// Справочники для выпадающих списков
app.get('/api/meta', async (_req, res) => {
  try {
    const [categories, publishers, genres, authors, positions, employees, readers, eligibleCopies] = await Promise.all([
      pool.query('SELECT * FROM reader_category ORDER BY category_id'),
      pool.query('SELECT * FROM publisher ORDER BY name'),
      pool.query('SELECT * FROM genre ORDER BY name'),
      pool.query("SELECT author_id, CONCAT_WS(' ', last_name, first_name, middle_name) AS full_name FROM author ORDER BY last_name"),
      pool.query('SELECT * FROM position ORDER BY position_id'),
      pool.query(`
        SELECT e.employee_id, CONCAT_WS(' ', e.last_name, e.first_name, e.middle_name) AS full_name, p.name AS position_name
        FROM employee e
        JOIN position p ON p.position_id = e.position_id
        ORDER BY e.last_name
      `),
      pool.query(`
        SELECT r.reader_id, r.card_number,
               CONCAT_WS(' ', r.last_name, r.first_name, r.middle_name) AS full_name,
               r.is_active, rc.loan_days, rc.max_books
        FROM reader r
        JOIN reader_category rc ON rc.category_id = r.category_id
        ORDER BY r.last_name
      `),
      pool.query(`
        SELECT bc.copy_id, bc.inventory_number, bc.status, bc.shelf_location,
               b.title AS book_title, b.age_rating,
               res.reader_id AS reserved_by_reader_id,
               CONCAT_WS(' ', r.last_name, LEFT(r.first_name, 1) || '.') AS reserved_by_name
        FROM book_copy bc
        JOIN book b ON b.book_id = bc.book_id
        LEFT JOIN reservation res ON res.copy_id = bc.copy_id AND res.status = 'active'
        LEFT JOIN reader r ON r.reader_id = res.reader_id
        WHERE bc.status IN ('available', 'reserved')
        ORDER BY b.title, bc.inventory_number
      `),
    ]);

    res.json({
      categories: categories.rows,
      publishers: publishers.rows,
      genres: genres.rows,
      authors: authors.rows,
      positions: positions.rows,
      employees: employees.rows,
      readers: readers.rows,
      eligibleCopies: eligibleCopies.rows,
    });
  } catch (err) {
    handlePgError(res, err);
  }
});

// Каталог книг
app.get('/api/books', async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    const params = [];
    let where = '';
    if (q) {
      params.push(`%${q}%`);
      where = `
        WHERE b.title ILIKE $1
           OR b.isbn ILIKE $1
           OR g.name ILIKE $1
           OR g.bbk_code ILIKE $1
           OR EXISTS (
             SELECT 1 FROM book_author ba2
             JOIN author a2 ON a2.author_id = ba2.author_id
             WHERE ba2.book_id = b.book_id
               AND CONCAT_WS(' ', a2.last_name, a2.first_name, a2.middle_name) ILIKE $1
           )
      `;
    }

    const { rows } = await pool.query(
      `
      SELECT
        b.book_id,
        b.isbn,
        b.title,
        b.publish_year,
        b.pages,
        b.price,
        b.age_rating,
        p.name AS publisher_name,
        g.name AS genre_name,
        g.bbk_code,
        COALESCE(
          STRING_AGG(DISTINCT CONCAT_WS(' ', a.last_name, LEFT(a.first_name, 1) || '.'), ', '),
          'Без автора'
        ) AS authors,
        COUNT(DISTINCT bc.copy_id) FILTER (WHERE bc.status = 'available')::int AS available_copies,
        COUNT(DISTINCT bc.copy_id)::int AS total_copies
      FROM book b
      JOIN publisher p ON p.publisher_id = b.publisher_id
      JOIN genre g ON g.genre_id = b.genre_id
      LEFT JOIN book_author ba ON ba.book_id = b.book_id
      LEFT JOIN author a ON a.author_id = ba.author_id
      LEFT JOIN book_copy bc ON bc.book_id = b.book_id AND bc.status <> 'written_off'
      ${where}
      GROUP BY b.book_id, p.name, g.name, g.bbk_code
      ORDER BY b.title
      `,
      params
    );
    res.json(rows);
  } catch (err) {
    handlePgError(res, err);
  }
});

// Экземпляры конкретной книги
app.get('/api/books/:id/copies', async (req, res) => {
  try {
    const bookId = Number(req.params.id);
    const { rows } = await pool.query(
      `
      SELECT copy_id, inventory_number, acquisition_date, condition, status, shelf_location
      FROM book_copy
      WHERE book_id = $1
      ORDER BY inventory_number
      `,
      [bookId]
    );
    res.json(rows);
  } catch (err) {
    handlePgError(res, err);
  }
});

// Добавление новой книги (и при желании первого экземпляра)
app.post('/api/books', async (req, res) => {
  const client = await pool.connect();
  try {
    const {
      isbn,
      title,
      publish_year,
      pages,
      price,
      age_rating,
      publisher_id,
      genre_id,
      author_ids,
      inventory_number,
      shelf_location,
    } = req.body;

    if (!isbn || !title || !publish_year || !pages || price === undefined || !publisher_id || !genre_id) {
      return res.status(400).json({ error: 'Заполните все обязательные поля книги.' });
    }

    await client.query('BEGIN');
    const bookRes = await client.query(
      `
      INSERT INTO book (isbn, title, publish_year, pages, price, age_rating, publisher_id, genre_id)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      RETURNING *
      `,
      [isbn.trim(), title.trim(), Number(publish_year), Number(pages), Number(price), age_rating || '0+', Number(publisher_id), Number(genre_id)]
    );
    const book = bookRes.rows[0];

    const authorsArr = Array.isArray(author_ids) ? author_ids : author_ids ? [author_ids] : [];
    for (const aid of authorsArr) {
      await client.query(
        'INSERT INTO book_author (book_id, author_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [book.book_id, Number(aid)]
      );
    }

    if (inventory_number && inventory_number.trim()) {
      await client.query(
        `
        INSERT INTO book_copy (inventory_number, book_id, acquisition_date, condition, status, shelf_location)
        VALUES ($1, $2, CURRENT_DATE, 'отличное', 'available', $3)
        `,
        [inventory_number.trim(), book.book_id, (shelf_location || 'Зал 1, стеллаж А-1').trim()]
      );
    }

    await client.query('COMMIT');
    res.status(201).json(book);
  } catch (err) {
    await client.query('ROLLBACK');
    handlePgError(res, err);
  } finally {
    client.release();
  }
});

// Добавление экземпляра к существующей книге
app.post('/api/copies', async (req, res) => {
  try {
    const { book_id, inventory_number, condition, shelf_location } = req.body;
    if (!book_id || !inventory_number || !shelf_location) {
      return res.status(400).json({ error: 'Укажите книгу, инвентарный номер и полку хранения.' });
    }
    const { rows } = await pool.query(
      `
      INSERT INTO book_copy (inventory_number, book_id, acquisition_date, condition, status, shelf_location)
      VALUES ($1, $2, CURRENT_DATE, $3, 'available', $4)
      RETURNING *
      `,
      [inventory_number.trim(), Number(book_id), condition || 'отличное', shelf_location.trim()]
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    handlePgError(res, err);
  }
});

// Читатели
app.get('/api/readers', async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    const params = [];
    let where = '';
    if (q) {
      params.push(`%${q}%`);
      where = `
        WHERE CONCAT_WS(' ', r.last_name, r.first_name, r.middle_name) ILIKE $1
           OR r.card_number ILIKE $1
           OR r.phone ILIKE $1
      `;
    }

    const { rows } = await pool.query(
      `
      SELECT
        r.reader_id,
        r.card_number,
        CONCAT_WS(' ', r.last_name, r.first_name, r.middle_name) AS full_name,
        r.birth_date,
        r.phone,
        r.email,
        r.address,
        r.is_active,
        rc.name AS category_name,
        rc.max_books,
        rc.loan_days,
        rc.fine_discount_pct,
        (SELECT COUNT(*)::int FROM loan l WHERE l.reader_id = r.reader_id AND l.status IN ('issued', 'overdue')) AS active_loans,
        COALESCE((
          SELECT SUM(f.amount)
          FROM fine f
          JOIN loan l ON l.loan_id = f.loan_id
          WHERE l.reader_id = r.reader_id AND f.status = 'unpaid'
        ), 0)::numeric(10,2) AS unpaid_fines
      FROM reader r
      JOIN reader_category rc ON rc.category_id = r.category_id
      ${where}
      ORDER BY r.reader_id
      `,
      params
    );
    res.json(rows);
  } catch (err) {
    handlePgError(res, err);
  }
});

// Регистрация читателя
app.post('/api/readers', async (req, res) => {
  try {
    const {
      card_number,
      last_name,
      first_name,
      middle_name,
      birth_date,
      passport_series,
      passport_number,
      address,
      phone,
      email,
      education,
      workplace_or_study,
      benefit_document,
      category_id,
    } = req.body;

    if (!card_number || !last_name || !first_name || !birth_date || !passport_series || !passport_number || !address || !phone || !category_id) {
      return res.status(400).json({ error: 'Заполните все обязательные поля читателя.' });
    }

    const { rows } = await pool.query(
      `
      INSERT INTO reader (
        card_number, last_name, first_name, middle_name, birth_date,
        passport_series, passport_number, address, phone, email,
        education, workplace_or_study, benefit_document, category_id
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
      RETURNING *
      `,
      [
        card_number.trim(),
        last_name.trim(),
        first_name.trim(),
        middle_name ? middle_name.trim() : null,
        birth_date,
        passport_series.trim(),
        passport_number.trim(),
        address.trim(),
        phone.trim(),
        email ? email.trim() : null,
        education ? education.trim() : null,
        workplace_or_study ? workplace_or_study.trim() : null,
        benefit_document ? benefit_document.trim() : null,
        Number(category_id),
      ]
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    handlePgError(res, err);
  }
});

// Печатный отчёт «Формуляр читателя» из v_reader_formular
app.get('/api/readers/:id/formular', async (req, res) => {
  try {
    const readerId = Number(req.params.id);
    const { rows } = await pool.query(
      `
      SELECT *
      FROM v_reader_formular
      WHERE reader_id = $1
      ORDER BY issue_date ASC NULLS LAST, loan_id ASC
      `,
      [readerId]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Читатель не найден.' });
    }
    const head = rows[0];
    const reader = {
      reader_id: head.reader_id,
      card_number: head.card_number,
      reader_full_name: head.reader_full_name,
      birth_date: head.birth_date,
      education: head.education,
      workplace_or_study: head.workplace_or_study,
      passport: head.passport,
      address: head.address,
      phone: head.phone,
      email: head.email,
      category_name: head.category_name,
      benefit_document: head.benefit_document,
      registration_date: head.registration_date,
      reregistration_date: head.reregistration_date,
    };
    const loans = rows
      .filter((r) => r.loan_id !== null)
      .map((r) => ({
        loan_id: r.loan_id,
        issue_date: r.issue_date,
        due_date: r.due_date,
        return_date: r.return_date,
        renew_count: r.renew_count,
        loan_status: r.loan_status,
        inventory_number: r.inventory_number,
        bbk_code: r.bbk_code,
        book_title: r.book_title,
        authors: r.authors,
        librarian_short: r.librarian_short,
        fine_total: r.fine_total,
      }));

    res.json({ reader, loans });
  } catch (err) {
    handlePgError(res, err);
  }
});

// Выдачи
app.get('/api/loans', async (req, res) => {
  try {
    const status = (req.query.status || '').trim();
    const params = [];
    let where = '';
    if (status === 'active') {
      where = "WHERE l.status IN ('issued', 'overdue')";
    } else if (status && ['issued', 'overdue', 'returned', 'lost'].includes(status)) {
      params.push(status);
      where = 'WHERE l.status = $1';
    }

    const { rows } = await pool.query(
      `
      SELECT
        l.loan_id,
        l.reader_id,
        r.card_number,
        CONCAT_WS(' ', r.last_name, r.first_name, r.middle_name) AS reader_fio,
        bc.copy_id,
        bc.inventory_number,
        b.title AS book_title,
        CONCAT_WS(' ', e.last_name, LEFT(e.first_name, 1) || '.') AS employee_short,
        l.issue_date,
        l.due_date,
        l.return_date,
        l.renew_count,
        l.status,
        CASE
          WHEN l.status IN ('issued', 'overdue')
          THEN fn_calculate_overdue_fine(l.loan_id, CURRENT_DATE)
          ELSE 0.00
        END AS current_fine
      FROM loan l
      JOIN reader r ON r.reader_id = l.reader_id
      JOIN book_copy bc ON bc.copy_id = l.copy_id
      JOIN book b ON b.book_id = bc.book_id
      JOIN employee e ON e.employee_id = l.employee_id
      ${where}
      ORDER BY
        CASE WHEN l.status IN ('overdue', 'issued') THEN 0 ELSE 1 END,
        l.due_date ASC,
        l.loan_id DESC
      `,
      params
    );
    res.json(rows);
  } catch (err) {
    handlePgError(res, err);
  }
});

// Оформление новой выдачи (триггеры проверят лимит, активность, возраст, бронь)
app.post('/api/loans', async (req, res) => {
  try {
    const { reader_id, copy_id, employee_id, due_date } = req.body;
    if (!reader_id || !copy_id || !employee_id) {
      return res.status(400).json({ error: 'Выберите читателя, экземпляр и библиотекаря.' });
    }

    let finalDueDate = due_date;
    if (!finalDueDate) {
      const catRes = await pool.query(
        `
        SELECT (CURRENT_DATE + rc.loan_days)::date AS calc_due
        FROM reader r
        JOIN reader_category rc ON rc.category_id = r.category_id
        WHERE r.reader_id = $1
        `,
        [Number(reader_id)]
      );
      if (catRes.rows.length === 0) {
        return res.status(404).json({ error: 'Читатель не найден.' });
      }
      finalDueDate = catRes.rows[0].calc_due;
    }

    const { rows } = await pool.query(
      `
      INSERT INTO loan (reader_id, copy_id, employee_id, issue_date, due_date, status)
      VALUES ($1, $2, $3, CURRENT_DATE, $4, 'issued')
      RETURNING *
      `,
      [Number(reader_id), Number(copy_id), Number(employee_id), finalDueDate]
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    handlePgError(res, err);
  }
});

// Продление выдачи (+14 дней, не более 2 раз)
app.post('/api/loans/:id/renew', async (req, res) => {
  try {
    const loanId = Number(req.params.id);
    const loanRes = await pool.query('SELECT * FROM loan WHERE loan_id = $1', [loanId]);
    if (loanRes.rows.length === 0) {
      return res.status(404).json({ error: 'Выдача не найдена.' });
    }
    const loan = loanRes.rows[0];
    if (loan.status !== 'issued') {
      return res.status(400).json({ error: 'Продлить можно только активную непросроченную выдачу.' });
    }
    if (loan.renew_count >= 2) {
      return res.status(400).json({ error: 'Превышен лимит продлений (максимум 2 раза).' });
    }
    const resCheck = await pool.query(
      "SELECT 1 FROM reservation WHERE copy_id = $1 AND status = 'active' LIMIT 1",
      [loan.copy_id]
    );
    if (resCheck.rows.length > 0) {
      return res.status(400).json({ error: 'Нельзя продлить: на экземпляр есть активное бронирование.' });
    }

    const { rows } = await pool.query(
      `
      UPDATE loan
         SET due_date = (due_date + INTERVAL '14 days')::date,
             renew_count = renew_count + 1
       WHERE loan_id = $1
      RETURNING *
      `,
      [loanId]
    );
    res.json(rows[0]);
  } catch (err) {
    handlePgError(res, err);
  }
});

// Возврат книги (с авторасчётом штрафа при просрочке)
app.post('/api/loans/:id/return', async (req, res) => {
  const client = await pool.connect();
  try {
    const loanId = Number(req.params.id);
    await client.query('BEGIN');

    const loanRes = await client.query('SELECT * FROM loan WHERE loan_id = $1 FOR UPDATE', [loanId]);
    if (loanRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Выдача не найдена.' });
    }
    const loan = loanRes.rows[0];
    if (!['issued', 'overdue'].includes(loan.status)) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Эта выдача уже закрыта.' });
    }

    const calcRes = await client.query(
      `
      SELECT
        GREATEST(0, (CURRENT_DATE - due_date))::int AS days_overdue,
        fn_calculate_overdue_fine($1, CURRENT_DATE) AS fine_amount
      FROM loan
      WHERE loan_id = $1
      `,
      [loanId]
    );
    const daysOverdue = calcRes.rows[0].days_overdue;
    const fineAmount = Number(calcRes.rows[0].fine_amount || 0);

    const updatedRes = await client.query(
      `
      UPDATE loan
         SET status = 'returned',
             return_date = CURRENT_DATE
       WHERE loan_id = $1
      RETURNING *
      `,
      [loanId]
    );

    let fineCreated = null;
    if (daysOverdue > 0 && fineAmount > 0) {
      const existingFine = await client.query(
        "SELECT fine_id FROM fine WHERE loan_id = $1 AND reason = 'overdue' AND status = 'unpaid' LIMIT 1",
        [loanId]
      );
      if (existingFine.rows.length > 0) {
        const fRes = await client.query(
          `
          UPDATE fine
             SET days_overdue = $2, amount = $3, issued_date = CURRENT_DATE
           WHERE fine_id = $1
          RETURNING *
          `,
          [existingFine.rows[0].fine_id, daysOverdue, fineAmount]
        );
        fineCreated = fRes.rows[0];
      } else {
        const fRes = await client.query(
          `
          INSERT INTO fine (loan_id, reason, days_overdue, daily_rate, amount, issued_date, status)
          VALUES ($1, 'overdue', $2, 10.00, $3, CURRENT_DATE, 'unpaid')
          RETURNING *
          `,
          [loanId, daysOverdue, fineAmount]
        );
        fineCreated = fRes.rows[0];
      }
    }

    await client.query('COMMIT');
    res.json({ loan: updatedRes.rows[0], fine: fineCreated });
  } catch (err) {
    await client.query('ROLLBACK');
    handlePgError(res, err);
  } finally {
    client.release();
  }
});

// Бронирования
app.get('/api/reservations', async (_req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT
        res.reservation_id,
        res.reader_id,
        r.card_number,
        CONCAT_WS(' ', r.last_name, r.first_name, r.middle_name) AS reader_fio,
        bc.copy_id,
        bc.inventory_number,
        b.title AS book_title,
        res.reserved_at,
        res.expires_at,
        res.status
      FROM reservation res
      JOIN reader r ON r.reader_id = res.reader_id
      JOIN book_copy bc ON bc.copy_id = res.copy_id
      JOIN book b ON b.book_id = bc.book_id
      ORDER BY CASE WHEN res.status = 'active' THEN 0 ELSE 1 END, res.reserved_at DESC
    `);
    res.json(rows);
  } catch (err) {
    handlePgError(res, err);
  }
});

app.post('/api/reservations', async (req, res) => {
  try {
    const { reader_id, copy_id } = req.body;
    if (!reader_id || !copy_id) {
      return res.status(400).json({ error: 'Выберите читателя и свободный экземпляр.' });
    }
    const { rows } = await pool.query(
      `
      INSERT INTO reservation (reader_id, copy_id, reserved_at, expires_at, status)
      VALUES ($1, $2, CURRENT_DATE, (CURRENT_DATE + INTERVAL '3 days')::date, 'active')
      RETURNING *
      `,
      [Number(reader_id), Number(copy_id)]
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    handlePgError(res, err);
  }
});

app.post('/api/reservations/:id/cancel', async (req, res) => {
  try {
    const resId = Number(req.params.id);
    const { rows } = await pool.query(
      `
      UPDATE reservation
         SET status = 'cancelled'
       WHERE reservation_id = $1 AND status = 'active'
      RETURNING *
      `,
      [resId]
    );
    if (rows.length === 0) {
      return res.status(400).json({ error: 'Активное бронирование не найдено.' });
    }
    res.json(rows[0]);
  } catch (err) {
    handlePgError(res, err);
  }
});

// Штрафы
app.get('/api/fines', async (_req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT
        f.fine_id,
        f.loan_id,
        r.card_number,
        CONCAT_WS(' ', r.last_name, r.first_name, r.middle_name) AS reader_fio,
        r.phone,
        b.title AS book_title,
        bc.inventory_number,
        f.reason,
        f.days_overdue,
        f.daily_rate,
        f.amount,
        f.issued_date,
        f.paid_date,
        f.status
      FROM fine f
      JOIN loan l ON l.loan_id = f.loan_id
      JOIN reader r ON r.reader_id = l.reader_id
      JOIN book_copy bc ON bc.copy_id = l.copy_id
      JOIN book b ON b.book_id = bc.book_id
      ORDER BY CASE WHEN f.status = 'unpaid' THEN 0 ELSE 1 END, f.issued_date DESC
    `);
    res.json(rows);
  } catch (err) {
    handlePgError(res, err);
  }
});

app.post('/api/fines/:id/pay', async (req, res) => {
  try {
    const fineId = Number(req.params.id);
    const { rows } = await pool.query(
      `
      UPDATE fine
         SET status = 'paid', paid_date = CURRENT_DATE
       WHERE fine_id = $1 AND status = 'unpaid'
      RETURNING *
      `,
      [fineId]
    );
    if (rows.length === 0) {
      return res.status(400).json({ error: 'Неоплаченный штраф не найден.' });
    }
    res.json(rows[0]);
  } catch (err) {
    handlePgError(res, err);
  }
});

app.post('/api/fines/:id/waive', async (req, res) => {
  try {
    const fineId = Number(req.params.id);
    const { rows } = await pool.query(
      `
      UPDATE fine
         SET status = 'waived'
       WHERE fine_id = $1 AND status = 'unpaid'
      RETURNING *
      `,
      [fineId]
    );
    if (rows.length === 0) {
      return res.status(400).json({ error: 'Неоплаченный штраф не найден.' });
    }
    res.json(rows[0]);
  } catch (err) {
    handlePgError(res, err);
  }
});

// Сотрудники
app.get('/api/employees', async (_req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT
        e.employee_id,
        CONCAT_WS(' ', e.last_name, e.first_name, e.middle_name) AS full_name,
        e.birth_date,
        e.phone,
        e.email,
        e.hire_date,
        p.name AS position_name
      FROM employee e
      JOIN position p ON p.position_id = e.position_id
      ORDER BY e.employee_id
    `);
    res.json(rows);
  } catch (err) {
    handlePgError(res, err);
  }
});

app.post('/api/employees', async (req, res) => {
  try {
    const { last_name, first_name, middle_name, birth_date, phone, email, hire_date, position_id } = req.body;
    if (!last_name || !first_name || !birth_date || !phone || !hire_date || !position_id) {
      return res.status(400).json({ error: 'Заполните все обязательные поля сотрудника.' });
    }
    const { rows } = await pool.query(
      `
      INSERT INTO employee (last_name, first_name, middle_name, birth_date, phone, email, hire_date, position_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
      RETURNING *
      `,
      [
        last_name.trim(),
        first_name.trim(),
        middle_name ? middle_name.trim() : null,
        birth_date,
        phone.trim(),
        email ? email.trim() : null,
        hire_date,
        Number(position_id),
      ]
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    handlePgError(res, err);
  }
});

app.listen(PORT, () => {
  console.log(`Library app running at http://localhost:${PORT}`);
});
