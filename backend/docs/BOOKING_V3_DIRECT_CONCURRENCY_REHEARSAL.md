# Booking V3 Direct Contact — PostgreSQL concurrency rehearsal

Suite này chỉ dành cho PostgreSQL local rehearsal đã pin. Không dùng với `sanCauLong`, Supabase, `DATABASE_URL`, `DIRECT_URL` hoặc `backend/.env`.

## Phạm vi

- Hai Customer cạnh tranh cùng slot; chỉ một booking thắng.
- Idempotency cùng `create_request_id`, recovery và payload khác key cũ.
- Pending limit 2, kể cả hai request đồng thời trên các slot khác nhau.
- Owner confirm cạnh tranh với Customer cancel.
- Customer/Owner cancel chỉ nhả lock của booking tương ứng.
- Direct Contact không cần BankAccount/BIN, không expiry và lưu snapshot phone/Zalo.
- Ownership/role fail-closed; Owner khác và Admin không xác nhận tiền thay Owner.
- Pre/post verifier bảo toàn fixture V1/V2 và schema/migration 7/7.

Suite VietQR lịch sử `test/booking-v3.integration.js` được giữ riêng; suite Direct không thay thế regression đó.

## Các lớp bảo vệ

1. Target pin: `127.0.0.1:5432`, database `booking_v3_rehearsal`, user `booking_v3_runner`, OID `16949` và fingerprint độc lập.
2. Ba confirmation: rehearsal writes, live test writes và Direct concurrency writes.
3. Session advisory lock dùng chung với integration/manual/migration tooling, giữ xuyên suốt pre-verifier, test, cleanup và post-verifier.
4. Coordinator xóa `DATABASE_URL`/`DIRECT_URL` khỏi child; không có fallback `.env`.
5. Mọi record được ghi vào recovery manifest theo exact ID. Pending operation được ghi trước INSERT.
6. Cleanup chỉ dùng các ID của run hiện tại và chạy trong `finally`. Không truncate/reset/seed/migrate.
7. Nếu test, cleanup hoặc post-verifier lỗi, exit code khác 0 và manifest được giữ để inspection/recovery exact-ID.

Process bị kill cứng giữa lúc INSERT và ghi ID vẫn có thể để lại `pending_operations`. Khi đó không chạy lại suite và không cleanup theo prefix. Inspector read-only hiện chấp nhận đúng prefix Direct gắn với cùng run ID; cleanup tiếp theo phải được chuẩn bị theo exact IDs quan sát được và phê duyệt riêng.

## Lệnh dự kiến (chưa chạy trong Task 10I-D.1)

Trong cửa sổ PowerShell đã có đủ biến `BOOKING_V3_REHEARSAL_*`, fingerprint được xác minh độc lập và confirmation rehearsal:

```powershell
Set-Location 'C:\path\to\project\backend'
npm.cmd run run:booking-v3:direct:rehearsal -- -ConfirmRun I_APPROVE_BOOKING_V3_DIRECT_CONCURRENCY_WRITES
```

Chỉ chạy sau phê duyệt riêng cho PostgreSQL writes. Không chạy song song manual launcher hoặc suite integration khác.
