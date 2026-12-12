# Runbook

Mọi lệnh chạy trên VPS, trong thư mục `deploy/` của bản clone repo hạ tầng `virtual-office` (VPS chỉ cần repo này; code của
backend, worker, web, kit đến dưới dạng image). Compose project mặc định `deploy`.
Viết tắt: `dc="docker compose -f docker-compose.prod.yml --env-file .env --env-file tags.env"`.
Tag image đang chạy của từng service nằm ở `tags.env` (`BACKEND_TAG`, `WORKER_TAG`, `WEB_TAG`, `KIT_TAG`), do `deploy.sh` ghi; đừng sửa tay khi đang có deploy chạy.

## Cài đặt lần đầu

1. Cài Docker, clone repo, mở cổng 80 và 443 (UDP 443 cho HTTP/3).
2. `cp .env.example .env && chmod 600 .env`, điền mọi giá trị (`openssl rand -hex 32` cho secret, riêng `MASTER_KEY` dùng `openssl rand -base64 32`). `DOMAIN` phải trỏ A/AAAA về VPS trước khi deploy để Let's Encrypt cấp được chứng chỉ.
3. Image GHCR riêng tư ở lần push đầu. Chọn một trong hai:
   - đổi 4 package `virtual-office-{backend,worker,web,kit}` sang Public trong GitHub (Package settings);
   - hoặc `docker login ghcr.io -u <user>` với PAT chỉ có `read:packages`.
4. `./deploy.sh all latest`. Lệnh này tạo `tags.env`. Sau khi tách repo không còn sha nào có đủ image của cả 4 service, nên
   `all` chỉ dùng với `latest`; muốn ghim sha thì tiếp theo chạy `./deploy.sh <service> <sha>` cho từng service.

### Chuyển từ bản deploy một tag (`.tag`) sang deploy theo service

Làm tay một lần ngay sau khi merge PR tách deploy. Trước lần chạy này, cả 5 job CD đều lỗi (`tags.env missing`, compose mới
cần `edge` và `kit`).

1. Chờ mọi workflow của commit merge xanh: commit đó đổi mọi thư mục nên có đủ 4 image cùng sha.
2. Trên VPS: `git fetch && git checkout <sha merge> && deploy/deploy.sh all <sha merge>`. Lệnh tạo `tags.env`, đổi service
   `caddy` cũ thành `edge` + `web` + `kit` (volume `caddy_data` giữ nguyên chứng chỉ), rồi xoá `.tag`.
3. Lỗi ở bước 2 thì chưa có `tags.env` cũ để quay về: khôi phục bằng bản cũ,
   `git checkout <sha cũ trong .tag> && deploy/deploy.sh <sha cũ>` (script cũ nhận một tham số).

## Deploy và rollback

- Deploy một service: `./deploy.sh <backend|worker|web|kit> <tag>`. Script sửa đúng dòng của service đó trong `tags.env`,
  `up -d --no-deps <service>` (service khác không restart), chờ healthcheck của chính nó tối đa 120 s.
- Rollback tự động: health không xanh thì script ghi lại tag cũ, dựng lại service đó và thoát mã 1.
- `edge` (Caddy biên: TLS, header bảo mật, chặn `/internal/*`, định tuyến `/kit/*` tới `kit`, `/api`, `/ws` tới `backend`, còn lại tới `web`) chạy image `caddy:2` với
  `Caddyfile` mount từ `deploy/`, không có tag. Sau khi đổi `Caddyfile`: `./deploy.sh edge <sha>` kiểm cú pháp rồi mới tạo lại
  container, và chỉ tạo lại khi `Caddyfile` thật sự khác bản container đang chạy (tạo lại làm rớt mọi WebSocket). Sau khi tạo
  lại, script gọi `https://<DOMAIN>/actuator/health` qua edge; không 2xx trong 120 s thì dựng lại bằng `Caddyfile` cũ và thoát
  mã 1 (file trên đĩa vẫn là bản mới đã commit: sửa rồi deploy lại). Chứng chỉ ở volume `caddy_data` giữ nguyên. Deploy `web`
  không động tới `edge`.
- Deploy tất cả: `./deploy.sh all latest` ghi cùng một tag cho mọi service, chờ health của tất cả; lỗi thì trả lại `tags.env`
  cũ. Không dùng `all <sha>`: mỗi service đến từ một repo nên không sha nào có đủ 4 image; ghim sha thì deploy từng service.
- Script bỏ qua (thoát 0) khi tag mới là commit cũ hơn tag đang chạy, để "Re-run jobs" một run CD cũ không âm thầm lùi
  phiên bản: `edge` so bằng git của repo này, các service khác hỏi compare API công khai của GitHub ở repo của service đó
  (`worker` ở `virtual-office-backend`). Rollback có chủ đích: `FORCE=1 ./deploy.sh <service> <tag cũ>` (xem tag đang chạy:
  `cat tags.env`).
- Tag chỉ nhận `[A-Za-z0-9_.-]`. Tag `latest` luôn được kéo lại từ GHCR.
- Mọi lần chạy `deploy.sh` (tay hay CD) xếp hàng bằng `flock` trên `deploy/.lock`.
- Thứ tự khi đổi API nội bộ (`/internal/*`, chỉ thêm): deploy backend trước worker. Cả hai ở repo `virtual-office-backend` và
  hai workflow chạy song song, nên merge phần backend trước, chờ `backend.yml` deploy xong rồi mới merge phần worker.
- Migration Flyway chạy khi backend khởi động, nên mọi migration phải tương thích ngược một phiên bản (chỉ thêm cột/bảng, đổi tên qua 2 lần deploy), nếu không rollback sẽ hỏng.
- Xem trạng thái và log: `dc ps`, `dc logs -f --tail=100 backend`.

## Deploy tự động (CD)

Mỗi repo tự deploy service của mình:

| Repo | Workflow | Service deploy | Package GHCR |
|---|---|---|---|
| `virtual-office-backend` | `backend.yml` (`backend/`), `worker.yml` (`agent-runtime/`) | `backend`, `worker` | `virtual-office-backend`, `virtual-office-worker` |
| `virtual-office-web` | `web.yml` | `web` | `virtual-office-web` |
| `virtual-office-kit` | `kit.yml` | `kit` | `virtual-office-kit` |
| `virtual-office` (repo này) | `edge.yml` (`deploy/`) | `edge` | không có |

Push lên `main` → test xanh → image của service lên GHCR → job `deploy` gọi workflow dùng chung
`philconal/virtual-office/.github/workflows/deploy.yml@main` (repo này public nên repo khác gọi được), SSH vào VPS, kéo `main`
mới nhất của repo hạ tầng rồi `deploy/deploy.sh <service> <sha>`. `sha` là commit của repo gọi. Các lần deploy xếp hàng bằng
`flock deploy/.lock` trên VPS. Chưa đặt `DEPLOY_HOST` ở repo nào thì job deploy của repo đó bị bỏ qua.

Bật một lần:

1. Trên VPS, tạo user deploy thuộc nhóm `docker` và có quyền ghi bản clone. Sinh khoá riêng cho CI:
   `ssh-keygen -t ed25519 -N '' -f vo-deploy`. Thêm `vo-deploy.pub` vào `~/.ssh/authorized_keys` của user đó,
   đứng đầu dòng là `restrict ` (tắt port forwarding, agent, pty). Bốn repo dùng chung một khoá.
2. Quyền package GHCR (chỉ làm được trên giao diện GitHub). Package do repo `virtual-office` tạo nên đang chỉ cho repo đó
   ghi; thiếu bước này thì job `image` của repo mới lỗi `denied: permission_denied: write_package`.
   Với từng package: github.com/users/philconal/packages/container/package/`<package>` → Package settings →
   "Manage Actions access" → "Add Repository" → chọn repo → Role **Write**:
   - `virtual-office-backend`, `virtual-office-worker` → `virtual-office-backend`;
   - `virtual-office-web` → `virtual-office-web`;
   - `virtual-office-kit` → `virtual-office-kit`.
   Sau đó vào tab Actions của repo đó → run `main` lỗi → "Re-run failed jobs". Có thể gỡ quyền của repo `virtual-office`
   khỏi 4 package (repo này không còn build image).
3. Làm ở **mỗi repo** (`virtual-office`, `-backend`, `-web`, `-kit`; tài khoản cá nhân không có secret cấp org):
   - Settings → Environments → tạo `production` (có thể bật "Required reviewers" để mỗi lần deploy chờ bấm duyệt).
   - Secrets cấp repo (hoặc secret của environment `production`): `DEPLOY_SSH_KEY` = nội dung file `vo-deploy`;
     `DEPLOY_KNOWN_HOSTS` = kết quả `ssh-keyscan -t ed25519 <host>` (đối chiếu fingerprint với
     `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` chạy trên VPS). `deploy.yml` khai báo hai secret này và job gọi
     truyền theo tên, không dùng `secrets: inherit` (GitHub chỉ ghi `inherit` cho repo cùng org/enterprise):
     `secrets: { DEPLOY_SSH_KEY: ${{ secrets.DEPLOY_SSH_KEY }}, DEPLOY_KNOWN_HOSTS: ${{ secrets.DEPLOY_KNOWN_HOSTS }} }`.
   - Variables cấp repo (không phải cấp environment, vì điều kiện `if` của job đọc trước khi vào environment):
     `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_PATH` (đường dẫn bản clone repo hạ tầng, vd `/opt/virtual-office`).
4. Bật bảo vệ nhánh `main` ở mỗi repo để chỉ code đã qua test mới tới được job này (xem README: check theo đường dẫn không đặt làm bắt buộc được).

- Bản clone trên VPS nằm ở trạng thái detached HEAD ở `main` của lần deploy gần nhất. Đừng sửa file đã commit trên VPS: lần `git checkout` sau sẽ báo lỗi và dừng deploy.
- Đổi compose của một service (env, volume) chỉ có hiệu lực ở lần deploy kế tiếp của service đó; `postgres`, `backup` không có
  workflow riêng: sau khi `edge.yml` chạy xong thì `dc up -d postgres backup`.
- `deploy.sh` bỏ qua sha cũ hơn tag đang chạy ở mọi service: `edge` so bằng git, backend, worker, web, kit hỏi compare API
  của GitHub (không cần token, giới hạn 60 lần/giờ mỗi IP). Không gọi được GitHub (mạng lỗi, 404, tag đang chạy là `latest`)
  thì script vẫn deploy như trước; chỉ trong trường hợp đó, "Re-run" một run CD cũ mới có thể lùi bản, nên tránh re-run run
  cũ nếu không chắc. Lùi bản có chủ đích luôn dùng `FORCE=1`.
- Rollback tay khi đã có CD: `FORCE=1 deploy/deploy.sh <service> <sha cũ>` (tag cũ xem ở `tags.env` hoặc lịch sử run của workflow).
- Chạy lại một lần deploy: tab Actions của repo tương ứng → run → "Re-run jobs".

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
2. Áp dụng: `dc up -d` (chỉ tạo lại container có env đổi, giữ nguyên tag).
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

- `dc logs edge | grep -i -E "acme|tls|error"`.
- Nguyên nhân thường gặp: DNS của `DOMAIN` chưa trỏ về VPS, cổng 80/443 bị firewall chặn, vượt giới hạn Let's Encrypt (chờ rồi `dc restart edge`).
- Chứng chỉ nằm trong volume `caddy_data`; không xoá volume này khi deploy.
