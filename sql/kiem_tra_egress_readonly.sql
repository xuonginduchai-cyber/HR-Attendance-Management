-- HR Croatia: kiểm tra số lượt gọi API tích lũy.
-- CHỈ ĐỌC: không ALTER / DROP / UPDATE / RESET; không chạy SQL tối ưu index lần nữa.
-- Chạy vào hai thời điểm, lưu lại sample_at và so sánh chênh lệch calls.
-- pg_stat_statements không báo byte egress; xem Usage/Observability để đo GB thực tế.

WITH stats AS (
    SELECT CASE
        WHEN query ILIKE '%"lookup_employee_attendance"(%'
            THEN 'RPC lookup_employee_attendance'
        WHEN query ILIKE '%"attendance_daily"%'
          AND query ILIKE '%WHERE%'
            THEN 'attendance_daily - filtered'
        WHEN query ILIKE '%"attendance_daily"%'
            THEN 'attendance_daily - unfiltered'
    END AS api_group,
    calls,
    total_exec_time
    FROM pg_stat_statements
    WHERE query ~* '^\s*WITH\s+pgrst_source\s+AS\s*\(\s*SELECT'
      AND (query ILIKE '%"attendance_daily"%' OR query ILIKE '%"lookup_employee_attendance"(%')
)
SELECT
    now() AS sample_at,
    api_group,
    sum(calls) AS total_calls,
    round(sum(total_exec_time)::numeric, 2) AS total_exec_time_ms,
    round((sum(total_exec_time) / NULLIF(sum(calls),0))::numeric, 2) AS avg_exec_time_ms
FROM stats
WHERE api_group IS NOT NULL
GROUP BY api_group
ORDER BY total_calls DESC;
