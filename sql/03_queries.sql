SET client_encoding = 'UTF8';

-- Активные выдачи и просрочки
SELECT
    l.loan_id,
    r.card_number,
    CONCAT_WS(' ', r.last_name, r.first_name, r.middle_name) AS reader_fio,
    bc.inventory_number,
    b.title AS book_title,
    l.issue_date,
    l.due_date,
    l.status
FROM loan l
JOIN reader r ON r.reader_id = l.reader_id
JOIN book_copy bc ON bc.copy_id = l.copy_id
JOIN book b ON b.book_id = bc.book_id
WHERE l.status IN ('issued', 'overdue')
ORDER BY l.due_date;

-- Неоплаченные штрафы
SELECT
    r.card_number,
    CONCAT_WS(' ', r.last_name, r.first_name, r.middle_name) AS reader_fio,
    r.phone,
    b.title AS book_title,
    f.reason,
    f.days_overdue,
    f.amount,
    f.status AS fine_status
FROM fine f
JOIN loan l ON l.loan_id = f.loan_id
JOIN reader r ON r.reader_id = l.reader_id
JOIN book_copy bc ON bc.copy_id = l.copy_id
JOIN book b ON b.book_id = bc.book_id
WHERE f.status = 'unpaid'
ORDER BY f.amount DESC;

-- Формуляр читателя
SELECT *
FROM v_reader_formular
WHERE card_number = 'ЧБ-2025-0001'
ORDER BY issue_date;

-- Наличие экземпляров в фонде
SELECT
    b.isbn,
    b.title,
    g.name AS genre,
    g.bbk_code,
    STRING_AGG(DISTINCT CONCAT_WS(' ', a.last_name, LEFT(a.first_name, 1) || '.'), ', ') AS authors,
    COUNT(DISTINCT bc.copy_id) FILTER (WHERE bc.status = 'available') AS available_copies,
    COUNT(DISTINCT bc.copy_id) AS total_copies
FROM book b
JOIN genre g ON g.genre_id = b.genre_id
LEFT JOIN book_author ba ON ba.book_id = b.book_id
LEFT JOIN author a ON a.author_id = ba.author_id
LEFT JOIN book_copy bc ON bc.book_id = b.book_id AND bc.status <> 'written_off'
GROUP BY b.book_id, b.isbn, b.title, g.name, g.bbk_code
ORDER BY b.title;

-- Расчёт пени на дату
SELECT
    l.loan_id,
    r.card_number,
    rc.name AS category,
    rc.fine_discount_pct,
    l.due_date,
    fn_calculate_overdue_fine(l.loan_id, DATE '2026-12-18') AS calculated_fine_rub
FROM loan l
JOIN reader r ON r.reader_id = l.reader_id
JOIN reader_category rc ON rc.category_id = r.category_id
WHERE l.status IN ('issued', 'overdue')
ORDER BY calculated_fine_rub DESC;

-- Статистика по жанрам
SELECT
    g.name AS genre,
    g.bbk_code,
    COUNT(l.loan_id) AS loans_count
FROM genre g
LEFT JOIN book b ON b.genre_id = g.genre_id
LEFT JOIN book_copy bc ON bc.book_id = b.book_id
LEFT JOIN loan l ON l.copy_id = bc.copy_id
GROUP BY g.genre_id, g.name, g.bbk_code
ORDER BY loans_count DESC, g.name;
