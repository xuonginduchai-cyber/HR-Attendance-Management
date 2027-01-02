# HR Croatia – Bản vá giảm Egress

**Đây là bản vá các file mã nguồn, không phải toàn bộ dự án.** Giữ lại ZIP gốc và chỉ áp dụng vào một bản sao để thử trước. Không cần đổi Supabase URL, API Key, cấu trúc bảng, hàm RPC, RLS hay công thức tính công/lương/phép. Không có migration SQL cần chạy.

## Nguyên nhân đã xác định trong mã nguồn

1. App.tsx bọc tất cả route bằng DataProvider. DataProvider tự gọi loadSupabaseData ngay khi mở trang, kể cả trang tra cứu công khai và trang login. Hàm kéo danh sách nhân viên, bảng lương, phép, lịch sử import và tối đa 35.000 dòng chấm công (lô 1.000), mặc dù tra cứu một nhân viên đã dùng RPC riêng.
2. fetchAttendanceByPeriod có useCallback phụ thuộc attendanceRecords và employees. AttendanceManagementPage lại có useEffect phụ thuộc chính callback này. Khi lần tải tháng cập nhật attendanceRecords thành mảng mới, callback đổi identity, effect gọi API nữa. Số lần tải lặp không giới hạn cho tới khi trang đóng hoặc lỗi.
3. Một lần đọc phát thông báo SYNC/FETCH; nhiều storage event và BroadcastChannel có thể kích hoạt các lần tra cứu RPC lặp. Hai nơi còn cùng ghi số lần tra cứu thất bại.
4. Check Lương và Tra Phép gọi lại cùng RPC dù dữ liệu đúng kỳ đã nằm trong kết quả. Ở các truy vấn chấm công trực tiếp, select('*') còn tải các cột thời gian tạo/cập nhật không dùng trong mapping.

## Thay đổi cụ thể

| File | Thay đổi |
|---|---|
| src/App.tsx | Chỉ tải tổng dữ liệu quản trị khi đã đăng nhập và đi vào /admin. DataContext vẫn được cung cấp ở trang công khai để hỗ trợ chế độ cục bộ cũ. |
| src/context/DataContext.tsx | Callback tải tháng ổn định, dùng state mới nhất qua ref; gộp request đang chạy cùng khóa; chờ tải quản trị ban đầu trước khi tải tháng để không ghi đè kết quả; chỉ phát sự kiện khi dữ liệu thực sự được thao tác, không phát khi đọc; xử lý trùng sự kiện đa tab. |
| src/pages/admin/AttendanceManagementPage.tsx | Tải lại đúng kỳ khi tháng/năm thay đổi hoặc có sự kiện ghi dữ liệu, không tải lại do chính kết quả đọc. |
| src/pages/lookup/EmployeeLookupPage.tsx | Dùng lại kết quả RPC trong bộ nhớ React khi chuyển tab cùng nhân viên/kỳ; chống kết quả cũ ghi đè kỳ mới, chỉ tự tải lại sau sự kiện thay đổi; giữ cơ chế kiểm tra PIN lương đang có trong source. |
| src/services/attendanceService.ts | Chỉ SELECT các cột chấm công thực sự được mapper sử dụng, giữ nguyên đầu ra, không sửa truy vấn ghi. |
| src/services/lookupService.ts | Chống request RPC trùng đang chạy; chỉ ghi nhận một lượt tra cứu; lỗi mạng/quota không tính là mã NV sai; khi thiếu công, tìm kỳ khác chỉ theo đúng nhân viên, không kéo toàn bộ bảng. |
| src/services/leaveService.ts | Khi xem phép, tra cứu bảng employee_leave_balances tùy chọn chỉ theo mã NV; nếu bảng không tồn tại thì dùng dữ liệu phép năm RPC trả về. |
| src/utils/singleFlight.ts | Tiện ích gộp request trong lúc đang tải; xóa khỏi Map khi request xong hoặc lỗi, không lưu cache dài hạn. |
| tests/egress-regression.test.cjs | Kiểm thử bổ sung bằng Supabase giả lập, không kết nối production. |
| sql/kiem_tra_egress_readonly.sql | Đo số lượt gọi SQL trước/sau; chỉ đọc, không đổi database. |

## Cách cài trên Windows

1. Giải nén **ZIP gốc** thành hai thư mục: một bản dự phòng không sửa và một bản kiểm thử.
2. Giải nén bản vá này. Mở thư mục HR-Croatia-Egress-Patch, chép thư mục **src** vào thư mục gốc của dự án kiểm thử (nơi có package.json), chọn Merge/Replace các file trùng tên. Chép thư mục tests và sql, cùng hướng dẫn này. Không thay cả thư mục src bằng việc xóa thư mục cũ; phải gộp thư mục để giữ nguyên file không nằm trong bản vá.
3. Giữ file .env gốc ở máy tính của bạn (không chia sẻ). Bản vá không có .env, .git, node_modules, dist, dữ liệu Excel hoặc khóa bí mật.
4. Mở VS Code ở thư mục dự án kiểm thử. Nếu phụ thuộc chưa được cài đúng nền tảng, chạy npm ci. Sau đó:

```powershell
node tests/egress-regression.test.cjs
node tests/suite.test.cjs
npm run build
npm run dev
```

Nếu npm run build báo lỗi thì không deploy. Kiểm thử ở đường dẫn Vite hiện ra. Không cần đổi .env hoặc chạy lệnh SQL thay đổi dữ liệu. Muốn kiểm thử dữ liệu thật, dùng môi trường staging/backup có quyền phù hợp; không tạo, xóa hoặc sửa dữ liệu nhân viên thật chỉ để thử.

## Checklist bắt buộc trước khi deploy

- [ ] Mở trang tra cứu công khai F12 → Network → Fetch/XHR; tải lại trang. Không có đợt tải hàng loạt attendance_daily/employees/attendance_summaries.
- [ ] Tra cứu một mã NV thử được phép sử dụng: một RPC lookup_employee_attendance cho mỗi lượt tra cứu (có thể có request phụ theo mã NV khi thiếu công hoặc mở phép).
- [ ] Xem chấm công chi tiết, công tăng ca, xuất Excel, lương bằng cơ chế PIN hiện có, phép năm. Đối chiếu với bản gốc, đổi tháng/năm và nhập mã khác.
- [ ] Nhấn Check Lương/Tra Phép cùng mã và kỳ: không gọi RPC mới chỉ vì đổi tab; vẫn có thể nhấn Tra cứu để lấy dữ liệu mới.
- [ ] Đăng nhập admin và mở Quản lý công. Sau một lần tải ban đầu, các request phân trang của kỳ đã chọn phải dừng, không lặp vô hạn. Đây vẫn là phân trang đầy đủ theo logic hiện có và vẫn cần tải tổng dữ liệu khi vào admin.
- [ ] Kiểm tra danh sách nhân viên, báo cáo thống kê, lịch sử nhập, bảng lương, phép, nhập Excel và thao tác chỉnh sửa/xóa trên **môi trường thử nghiệm**. Đối chiếu kết quả dữ liệu và xuất Excel trước/sau.
- [ ] Kiểm tra cập nhật đa tab sau thao tác ghi thực sự. Không có RPC lặp khi chỉ đọc dữ liệu.
- [ ] Kiểm tra năm/tháng không có dữ liệu; gợi ý kỳ khác có thể thiếu nếu RLS chặn đọc date/month/year theo nhân viên. Không nới lỏng RLS chỉ để hiện gợi ý; dropdown tháng/năm vẫn dùng được.
- [ ] Chỉ khi tất cả đạt mới triển khai bản build. Giữ bản build/commit cũ để có thể rollback.

## Kết quả kiểm tra ở đây

- TypeScript: kiểm tra noEmit đạt.
- Bộ test có sẵn: 184/184 đạt (các test hiện có chủ yếu mô phỏng nghiệp vụ và đọc file mẫu).
- Bộ test bổ sung: đạt các kiểm tra chống gọi trùng, giải phóng request khi lỗi, callback tải tháng ổn định, không tải tổng dữ liệu khi mở provider công khai, giữ tham số và mapping RPC, không tính lỗi quota là mã sai, tra cứu kỳ theo mã NV, và chuyển tab dùng lại kết quả.
- Chưa chạy build Vite hoàn chỉnh: node_modules trong ZIP gốc chứa binary Rollup cho Windows, môi trường kiểm thử Linux thiếu binary tương ứng. Chưa kiểm thử trình duyệt end-to-end hay Supabase thật. Không kết nối hoặc thay đổi database/live website.
- Không tuyên bố số GB tiết kiệm thực tế. Cần đo Egress sau khi triển khai và khi API được khôi phục. SQL kiểm tra đính kèm chỉ đo lượt gọi tích lũy; hai mẫu phải cùng kỳ thống kê để so sánh.

## Hoàn tác và hạn chế

Nếu lỗi, dùng lại thư mục/commit gốc hoặc build đã triển khai trước. Không cần rollback database vì bản vá không có DDL hoặc DML mới. Khi chỉ sao chép file cũ để rollback, nhớ bỏ src/utils/singleFlight.ts và tests/egress-regression.test.cjs nếu cần quay về chính xác.

Bản vá không thể gỡ quota Egress đã vượt. Nếu API trả 402 do quota, cần chờ Supabase cấp lại hạn mức hoặc giải quyết billing chính thức. Không áp dụng bản vá như biện pháp mở khóa.

Mã nguồn gốc có giao diện PIN bảo vệ hiển thị lương. PIN đó kiểm tra phía client; RPC chưa đăng nhập vẫn trả thông tin lương/ngân hàng cho mã NV, nên không phải bảo mật phía server. Rủi ro này chưa được giải quyết nhằm giữ mô hình tra cứu hiện hữu. Không lưu thêm payload lương/ngân hàng vào localStorage; các cache cục bộ cũ của hệ thống quản trị vẫn tồn tại, và chưa được thiết kế lại. Đề xuất xem xét tách riêng việc bảo mật server-side sau khi dịch vụ ổn định.
