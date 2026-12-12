# Runbook

Mọi lệnh chạy trên VPS, trong thư mục `deploy/` của bản clone repo. Compose project mặc định `deploy`.
Viết tắt: `dc="docker compose -f docker-compose.prod.yml"` và `export TAG=$(cat .tag)` trước khi dùng `dc`.

## Cài đặt lần đầu

1. Cài Docker, clone repo, mở cổng 80 và 443 (UDP 443 cho HTTP/3).
2. `cp .env.example .env && chmod 600 .env`, điền mọi giá trị (`openssl rand -hex 32` cho secret). `DOMAIN` phải trỏ A/AAAA về VPS trước khi deploy để Let's Encrypt cấp được chứng chỉ.
3. Image GHCR riêng tư ở lần push đầu. Chọn một trong hai:
   - đổi 3 package `virtual-office-{backend,worker,web}` sang Public trong GitHub (Package settings);
   - hoặc `docker login ghcr.io -u <user>` với PAT chỉ có `read:packages`.
4. `./deploy.sh <sha>` (sha của commit đã có image trên GHCR).

## Deploy và rollback

- Deploy: `./deploy.sh <sha>`. Script kéo image thiếu, `up -d`, chờ healthcheck backend tối đa 120 s. Thành công thì ghi sha vào `.tag`.
- Rollback tự động: health không xanh thì script `up -d` lại sha cũ trong `.tag` và thoát mã 1. Lần deploy đầu tiên (chưa có `.tag`) chỉ báo lỗi.
- Rollback tay: `./deploy.sh <sha cũ>`.
- Migration Flyway chạy khi backend khởi động, nên mọi migration phải tương thích ngược một phiên bản (chỉ thêm cột/bảng, đổi tên qua 2 lần deploy), nếu không rollback sẽ hỏng.
- Xem trạng thái và log: `dc ps`, `dc logs -f --tail=100 backend`.

## Giám sát

- `https://<domain>/actuator/health` công khai, có thành phần `db`. Đăng ký một uptime checker miễn phí ping mỗi 5 phút.
- `/actuator/metrics` chỉ truy cập được trong mạng Compose: `dc exec backend curl -s localhost:8080/actuator/metrics`.
- Mọi service có `restart: unless-stopped`.

## Sao lưu và khôi phục DB

- Service `backup` chạy `pg_dump -Fc` lúc 03:00 theo `TZ` (mặc định `Asia/Ho_Chi_Minh`) vào `deploy/backups/`: `daily-*.dump` giữ 7 ngày, `weekly-*.dump` (bản chủ nhật) giữ 28 ngày.
- Sao lưu ngay: `dc exec backup /backup.sh now`.
- Sao chép ra ngoài VPS (nên đặt cron trên máy khác): `rsync -a vps:/path/to/deploy/backups/ ./vo-backups/` hoặc `scp`. Image backup không có S3 client.
- Khôi phục: `./restore.sh backups/daily-YYYYMMDD-HHMMSS.dump`. Script dừng backend và worker, `pg_restore --clean --if-exists`, khởi động lại. Dữ liệu sau thời điểm dump sẽ mất.
- Khôi phục vào Postgres trống: `dc up -d postgres`, rồi chạy `restore.sh` như trên.
- Diễn tập định kỳ: chạy `backup.sh now`, đổi một dòng, `restore.sh`, kiểm tra dòng đó trở lại.

## Xoay vòng secret

1. Sửa `.env` (giữ quyền 600).
2. Áp dụng: `./deploy.sh $(cat .tag)` (tạo lại container với env mới).
- `JWT_SECRET`: mọi phiên đăng nhập bị đăng xuất.
- `INTERNAL_TOKEN`: đổi chung cho backend và worker, cùng một lần deploy.
- `POSTGRES_PASSWORD`: trước tiên `dc exec postgres psql -U postgres -c "ALTER USER postgres PASSWORD '<mới>'"`, sau đó sửa `.env` và deploy.
- `ADMIN_PASSWORD` chỉ dùng khi bảng users rỗng; đổi mật khẩu thật qua ứng dụng.
- `MASTER_KEY` (nếu có): đổi sẽ làm các token đã mã hoá không giải mã được; phải nhập lại connection.
- `ANTHROPIC_API_KEY`: sinh key mới ở console Anthropic, sửa `.env`, deploy, thu hồi key cũ.

## Worker treo, hàng đợi kẹt

- `dc logs --tail=200 worker`, `dc restart worker`.
- Kiểm tra hàng đợi:
  ```
  dc exec postgres psql -U postgres -d virtual_office -c "select status, count(*), min(created_at) from agent_executions group by status"
  dc exec postgres psql -U postgres -d virtual_office -c "select id, agent_id, worker_id, claimed_at from agent_executions where status='running' and claimed_at < now() - interval '30 minutes'"
  ```
- Execution `running` quá lâu sau khi worker đã restart: đặt lại `update agent_executions set status='queued', worker_id=null, claimed_at=null where id='<id>'`.
- Task `queued` mãi mà worker khoẻ: kiểm tra hạn mức chi phí (mục dưới) và key Anthropic của workspace.

## Vượt hạn mức chi phí

Task dùng model anthropic nằm ở `queued` và web hiện banner. Owner nâng hạn mức bằng `PATCH /api/workspaces/{id} {"monthlyBudgetUsd": N}` (hoặc qua mục "Chi phí"); task tự chạy tiếp khi hạn mức đủ.

## Let's Encrypt lỗi

- `dc logs caddy | grep -i -E "acme|tls|error"`.
- Nguyên nhân thường gặp: DNS của `DOMAIN` chưa trỏ về VPS, cổng 80/443 bị firewall chặn, vượt giới hạn Let's Encrypt (chờ rồi `dc restart caddy`).
- Chứng chỉ nằm trong volume `caddy_data`; không xoá volume này khi deploy.
