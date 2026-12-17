SET client_encoding = 'UTF8';

BEGIN;

DROP VIEW IF EXISTS v_reader_formular CASCADE;

DROP TABLE IF EXISTS fine CASCADE;
DROP TABLE IF EXISTS loan CASCADE;
DROP TABLE IF EXISTS reservation CASCADE;
DROP TABLE IF EXISTS book_copy CASCADE;
DROP TABLE IF EXISTS book_author CASCADE;
DROP TABLE IF EXISTS book CASCADE;
DROP TABLE IF EXISTS author CASCADE;
DROP TABLE IF EXISTS genre CASCADE;
DROP TABLE IF EXISTS publisher CASCADE;
DROP TABLE IF EXISTS reader CASCADE;
DROP TABLE IF EXISTS reader_category CASCADE;
DROP TABLE IF EXISTS employee CASCADE;
DROP TABLE IF EXISTS position CASCADE;

-- Должности
CREATE TABLE position (
    position_id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name        VARCHAR(100) NOT NULL UNIQUE,
    description TEXT
);

-- Сотрудники
CREATE TABLE employee (
    employee_id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    last_name   VARCHAR(100) NOT NULL,
    first_name  VARCHAR(100) NOT NULL,
    middle_name VARCHAR(100),
    birth_date  DATE NOT NULL,
    phone       VARCHAR(20) NOT NULL UNIQUE,
    email       VARCHAR(150) UNIQUE,
    hire_date   DATE NOT NULL,
    position_id INTEGER NOT NULL REFERENCES position(position_id),
    CONSTRAINT chk_employee_birth_date CHECK (birth_date <= CURRENT_DATE),
    CONSTRAINT chk_employee_hire_age CHECK (hire_date >= (birth_date + INTERVAL '18 years')::DATE),
    CONSTRAINT chk_employee_phone CHECK (phone ~ '^\+7 \d{3} \d{3}-\d{2}-\d{2}$')
);

-- Категории читателей
CREATE TABLE reader_category (
    category_id       INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name              VARCHAR(100) NOT NULL UNIQUE,
    max_books         INTEGER NOT NULL,
    loan_days         INTEGER NOT NULL,
    fine_discount_pct NUMERIC(5,2) NOT NULL DEFAULT 0.00,
    CONSTRAINT chk_category_max_books CHECK (max_books > 0),
    CONSTRAINT chk_category_loan_days CHECK (loan_days > 0),
    CONSTRAINT chk_category_discount CHECK (fine_discount_pct BETWEEN 0 AND 100)
);

-- Читатели
CREATE TABLE reader (
    reader_id           INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    card_number         VARCHAR(20) NOT NULL UNIQUE,
    last_name           VARCHAR(100) NOT NULL,
    first_name          VARCHAR(100) NOT NULL,
    middle_name         VARCHAR(100),
    birth_date          DATE NOT NULL,
    passport_series     CHAR(4) NOT NULL,
    passport_number     CHAR(6) NOT NULL,
    address             TEXT NOT NULL,
    phone               VARCHAR(20) NOT NULL UNIQUE,
    email               VARCHAR(150) UNIQUE,
    education           VARCHAR(100),
    workplace_or_study  VARCHAR(200),
    benefit_document    VARCHAR(100),
    registration_date   DATE NOT NULL DEFAULT CURRENT_DATE,
    reregistration_date DATE,
    is_active           BOOLEAN NOT NULL DEFAULT TRUE,
    category_id         INTEGER NOT NULL REFERENCES reader_category(category_id),
    CONSTRAINT uq_reader_passport UNIQUE (passport_series, passport_number),
    CONSTRAINT chk_reader_birth_date CHECK (birth_date <= CURRENT_DATE),
    CONSTRAINT chk_reader_passport_series CHECK (passport_series ~ '^\d{4}$'),
    CONSTRAINT chk_reader_passport_number CHECK (passport_number ~ '^\d{6}$'),
    CONSTRAINT chk_reader_phone CHECK (phone ~ '^\+7 \d{3} \d{3}-\d{2}-\d{2}$'),
    CONSTRAINT chk_reader_rereg_date CHECK (
        reregistration_date IS NULL OR reregistration_date >= registration_date
    )
);

-- Издательства
CREATE TABLE publisher (
    publisher_id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name         VARCHAR(150) NOT NULL UNIQUE,
    city         VARCHAR(100)
);

-- Жанры
CREATE TABLE genre (
    genre_id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name     VARCHAR(100) NOT NULL UNIQUE,
    bbk_code VARCHAR(30) NOT NULL
);

-- Авторы
CREATE TABLE author (
    author_id   INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    last_name   VARCHAR(100) NOT NULL,
    first_name  VARCHAR(100) NOT NULL,
    middle_name VARCHAR(100),
    birth_year  INTEGER,
    CONSTRAINT chk_author_birth_year CHECK (
        birth_year IS NULL OR (birth_year > 0 AND birth_year <= 2100)
    )
);

-- Книги
CREATE TABLE book (
    book_id      INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    isbn         VARCHAR(20) NOT NULL UNIQUE,
    title        VARCHAR(300) NOT NULL,
    publish_year INTEGER NOT NULL,
    pages        INTEGER NOT NULL,
    price        NUMERIC(10,2) NOT NULL,
    age_rating   VARCHAR(5) NOT NULL DEFAULT '0+',
    publisher_id INTEGER NOT NULL REFERENCES publisher(publisher_id),
    genre_id     INTEGER NOT NULL REFERENCES genre(genre_id),
    CONSTRAINT chk_book_publish_year CHECK (publish_year BETWEEN 1450 AND 2100),
    CONSTRAINT chk_book_pages CHECK (pages > 0),
    CONSTRAINT chk_book_price CHECK (price >= 0),
    CONSTRAINT chk_book_age_rating CHECK (age_rating IN ('0+', '6+', '12+', '16+', '18+'))
);

-- Авторство книг
CREATE TABLE book_author (
    book_id   INTEGER NOT NULL REFERENCES book(book_id) ON DELETE CASCADE,
    author_id INTEGER NOT NULL REFERENCES author(author_id) ON DELETE CASCADE,
    PRIMARY KEY (book_id, author_id)
);

-- Экземпляры книг
CREATE TABLE book_copy (
    copy_id          INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    inventory_number VARCHAR(30) NOT NULL UNIQUE,
    book_id          INTEGER NOT NULL REFERENCES book(book_id),
    acquisition_date DATE NOT NULL,
    condition        VARCHAR(30) NOT NULL,
    status           VARCHAR(20) NOT NULL DEFAULT 'available',
    shelf_location   VARCHAR(50) NOT NULL,
    CONSTRAINT chk_copy_condition CHECK (
        condition IN ('отличное', 'хорошее', 'удовлетворительное', 'требует ремонта', 'списан')
    ),
    CONSTRAINT chk_copy_status CHECK (
        status IN ('available', 'reserved', 'issued', 'lost', 'written_off')
    )
);

-- Бронирования
CREATE TABLE reservation (
    reservation_id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    reader_id      INTEGER NOT NULL REFERENCES reader(reader_id),
    copy_id        INTEGER NOT NULL REFERENCES book_copy(copy_id),
    reserved_at    DATE NOT NULL DEFAULT CURRENT_DATE,
    expires_at     DATE NOT NULL,
    status         VARCHAR(20) NOT NULL DEFAULT 'active',
    CONSTRAINT chk_reservation_dates CHECK (expires_at >= reserved_at),
    CONSTRAINT chk_reservation_status CHECK (
        status IN ('active', 'fulfilled', 'cancelled', 'expired')
    )
);

CREATE UNIQUE INDEX uq_reservation_active_copy
    ON reservation (copy_id)
    WHERE status = 'active';

-- Выдачи
CREATE TABLE loan (
    loan_id     INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    reader_id   INTEGER NOT NULL REFERENCES reader(reader_id),
    copy_id     INTEGER NOT NULL REFERENCES book_copy(copy_id),
    employee_id INTEGER NOT NULL REFERENCES employee(employee_id),
    issue_date  DATE NOT NULL DEFAULT CURRENT_DATE,
    due_date    DATE NOT NULL,
    return_date DATE,
    renew_count INTEGER NOT NULL DEFAULT 0,
    status      VARCHAR(20) NOT NULL DEFAULT 'issued',
    CONSTRAINT chk_loan_due_date CHECK (due_date >= issue_date),
    CONSTRAINT chk_loan_return_date CHECK (return_date IS NULL OR return_date >= issue_date),
    CONSTRAINT chk_loan_renew_count CHECK (renew_count BETWEEN 0 AND 2),
    CONSTRAINT chk_loan_status CHECK (status IN ('issued', 'returned', 'overdue', 'lost'))
);

CREATE UNIQUE INDEX uq_loan_active_copy
    ON loan (copy_id)
    WHERE status IN ('issued', 'overdue');

-- Штрафы
CREATE TABLE fine (
    fine_id      INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    loan_id      INTEGER NOT NULL REFERENCES loan(loan_id),
    reason       VARCHAR(20) NOT NULL,
    days_overdue INTEGER NOT NULL DEFAULT 0,
    daily_rate   NUMERIC(10,2) NOT NULL DEFAULT 10.00,
    amount       NUMERIC(10,2) NOT NULL,
    issued_date  DATE NOT NULL DEFAULT CURRENT_DATE,
    paid_date    DATE,
    status       VARCHAR(20) NOT NULL DEFAULT 'unpaid',
    CONSTRAINT chk_fine_reason CHECK (reason IN ('overdue', 'damage', 'loss')),
    CONSTRAINT chk_fine_days CHECK (days_overdue >= 0),
    CONSTRAINT chk_fine_rate CHECK (daily_rate >= 0),
    CONSTRAINT chk_fine_amount CHECK (amount >= 0),
    CONSTRAINT chk_fine_paid_date CHECK (paid_date IS NULL OR paid_date >= issued_date),
    CONSTRAINT chk_fine_status CHECK (status IN ('unpaid', 'paid', 'waived'))
);

-- Индексы
CREATE INDEX idx_employee_position ON employee (position_id);
CREATE INDEX idx_reader_category ON reader (category_id);
CREATE INDEX idx_reader_fio ON reader (last_name, first_name);
CREATE INDEX idx_book_title ON book (title);
CREATE INDEX idx_book_publisher ON book (publisher_id);
CREATE INDEX idx_book_genre ON book (genre_id);
CREATE INDEX idx_book_author_author ON book_author (author_id);
CREATE INDEX idx_book_copy_book ON book_copy (book_id);
CREATE INDEX idx_reservation_reader ON reservation (reader_id);
CREATE INDEX idx_reservation_copy ON reservation (copy_id);
CREATE INDEX idx_loan_reader ON loan (reader_id);
CREATE INDEX idx_loan_copy ON loan (copy_id);
CREATE INDEX idx_loan_employee ON loan (employee_id);
CREATE INDEX idx_fine_loan ON fine (loan_id);

-- Расчёт пени за просрочку
CREATE OR REPLACE FUNCTION fn_calculate_overdue_fine(
    p_loan_id INTEGER,
    p_as_of   DATE DEFAULT CURRENT_DATE
) RETURNS NUMERIC(10,2)
LANGUAGE sql
STABLE
AS $$
    SELECT ROUND(
        GREATEST(0, (p_as_of - l.due_date)) * 10.00 * (1.0 - rc.fine_discount_pct / 100.0),
        2
    )
    FROM loan l
    JOIN reader r ON r.reader_id = l.reader_id
    JOIN reader_category rc ON rc.category_id = r.category_id
    WHERE l.loan_id = p_loan_id;
$$;

-- Проверка ограничений перед выдачей
CREATE OR REPLACE FUNCTION fn_check_loan_before_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_is_active    BOOLEAN;
    v_birth_date   DATE;
    v_max_books    INTEGER;
    v_active_loans INTEGER;
    v_copy_status  VARCHAR(20);
    v_age_rating   VARCHAR(5);
    v_min_age      INTEGER;
    v_reader_age   INTEGER;
    v_res_reader   INTEGER;
BEGIN
    SELECT r.is_active, r.birth_date, rc.max_books
      INTO v_is_active, v_birth_date, v_max_books
      FROM reader r
      JOIN reader_category rc ON rc.category_id = r.category_id
     WHERE r.reader_id = NEW.reader_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Читатель с ID % не найден', NEW.reader_id;
    END IF;

    IF NEW.status IN ('issued', 'overdue') THEN
        IF NOT v_is_active THEN
            RAISE EXCEPTION 'Читательский билет (ID %) заблокирован или неактивен', NEW.reader_id;
        END IF;

        SELECT COUNT(*)
          INTO v_active_loans
          FROM loan
         WHERE reader_id = NEW.reader_id
           AND status IN ('issued', 'overdue');

        IF v_active_loans >= v_max_books THEN
            RAISE EXCEPTION 'Превышен лимит одновременной выдачи книг (%) для читателя ID %', v_max_books, NEW.reader_id;
        END IF;

        SELECT bc.status, b.age_rating
          INTO v_copy_status, v_age_rating
          FROM book_copy bc
          JOIN book b ON b.book_id = bc.book_id
         WHERE bc.copy_id = NEW.copy_id;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Экземпляр книги ID % не найден', NEW.copy_id;
        END IF;

        v_min_age := REPLACE(v_age_rating, '+', '')::INTEGER;
        v_reader_age := EXTRACT(YEAR FROM AGE(NEW.issue_date, v_birth_date))::INTEGER;
        IF v_reader_age < v_min_age THEN
            RAISE EXCEPTION 'Возраст читателя (% лет) не соответствует возрастному цензу издания (%)', v_reader_age, v_age_rating;
        END IF;

        IF v_copy_status = 'reserved' THEN
            SELECT reader_id
              INTO v_res_reader
              FROM reservation
             WHERE copy_id = NEW.copy_id AND status = 'active'
             LIMIT 1;
            IF v_res_reader IS NULL OR v_res_reader <> NEW.reader_id THEN
                RAISE EXCEPTION 'Экземпляр ID % забронирован другим читателем', NEW.copy_id;
            END IF;
        ELSIF v_copy_status <> 'available' THEN
            RAISE EXCEPTION 'Экземпляр ID % недоступен для выдачи (текущий статус: %)', NEW.copy_id, v_copy_status;
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_loan_before_insert
    BEFORE INSERT ON loan
    FOR EACH ROW
    EXECUTE FUNCTION fn_check_loan_before_insert();

-- Обновление статуса экземпляра при выдаче/возврате
CREATE OR REPLACE FUNCTION fn_sync_copy_status_on_loan()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW.status IN ('issued', 'overdue') THEN
        UPDATE book_copy SET status = 'issued' WHERE copy_id = NEW.copy_id;
        UPDATE reservation
           SET status = 'fulfilled'
         WHERE copy_id = NEW.copy_id
           AND reader_id = NEW.reader_id
           AND status = 'active';
    ELSIF NEW.status = 'returned' THEN
        UPDATE book_copy
           SET status = 'available'
         WHERE copy_id = NEW.copy_id
           AND status <> 'written_off';
    ELSIF NEW.status = 'lost' THEN
        UPDATE book_copy SET status = 'lost' WHERE copy_id = NEW.copy_id;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_loan_after_change
    AFTER INSERT OR UPDATE OF status ON loan
    FOR EACH ROW
    EXECUTE FUNCTION fn_sync_copy_status_on_loan();

-- Обновление статуса экземпляра при бронировании
CREATE OR REPLACE FUNCTION fn_sync_copy_status_on_reservation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_copy_status VARCHAR(20);
BEGIN
    IF TG_OP = 'INSERT' AND NEW.status = 'active' THEN
        SELECT status INTO v_copy_status FROM book_copy WHERE copy_id = NEW.copy_id;
        IF v_copy_status <> 'available' THEN
            RAISE EXCEPTION 'Невозможно забронировать экземпляр ID % в статусе %', NEW.copy_id, v_copy_status;
        END IF;
        UPDATE book_copy SET status = 'reserved' WHERE copy_id = NEW.copy_id;
    ELSIF TG_OP = 'UPDATE' AND OLD.status = 'active' AND NEW.status IN ('cancelled', 'expired') THEN
        UPDATE book_copy
           SET status = 'available'
         WHERE copy_id = NEW.copy_id AND status = 'reserved';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_reservation_after_change
    AFTER INSERT OR UPDATE OF status ON reservation
    FOR EACH ROW
    EXECUTE FUNCTION fn_sync_copy_status_on_reservation();

-- Представление для отчёта «Формуляр читателя»
CREATE VIEW v_reader_formular AS
SELECT
    r.reader_id,
    r.card_number,
    CONCAT_WS(' ', r.last_name, r.first_name, r.middle_name) AS reader_full_name,
    r.birth_date,
    r.education,
    r.workplace_or_study,
    r.passport_series || ' ' || r.passport_number AS passport,
    r.address,
    r.phone,
    r.email,
    rc.name AS category_name,
    r.benefit_document,
    r.registration_date,
    r.reregistration_date,
    l.loan_id,
    l.issue_date,
    l.due_date,
    l.return_date,
    l.renew_count,
    l.status AS loan_status,
    bc.inventory_number,
    g.bbk_code,
    b.title AS book_title,
    COALESCE(
        (
            SELECT STRING_AGG(
                CONCAT_WS(' ', a.last_name, LEFT(a.first_name, 1) || '.',
                          CASE WHEN a.middle_name IS NOT NULL THEN LEFT(a.middle_name, 1) || '.' END),
                ', ' ORDER BY a.last_name
            )
            FROM book_author ba
            JOIN author a ON a.author_id = ba.author_id
            WHERE ba.book_id = b.book_id
        ),
        'Без автора'
    ) AS authors,
    CONCAT_WS(' ', e.last_name, LEFT(e.first_name, 1) || '.') AS librarian_short,
    COALESCE(
        (SELECT SUM(f.amount) FROM fine f WHERE f.loan_id = l.loan_id),
        0.00
    ) AS fine_total
FROM reader r
JOIN reader_category rc ON rc.category_id = r.category_id
LEFT JOIN loan l ON l.reader_id = r.reader_id
LEFT JOIN book_copy bc ON bc.copy_id = l.copy_id
LEFT JOIN book b ON b.book_id = bc.book_id
LEFT JOIN genre g ON g.genre_id = b.genre_id
LEFT JOIN employee e ON e.employee_id = l.employee_id;

COMMIT;
