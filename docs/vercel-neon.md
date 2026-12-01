# Deploy Vercel + Neon

Bản này chạy API Node.js trên Vercel và lưu dữ liệu trong Neon PostgreSQL. Giao diện tối, trình sửa response, rule AND/OR, JSONPath/XML, CRUD và đường dẫn API được giữ nguyên.

## Chuẩn bị Neon trên máy

Trong Neon Console, mở **Connect**, chọn đúng branch/database/role rồi sao chép connection string có SSL. Đặt chuỗi này vào `.env` trên máy; không gửi mật khẩu trong chat hoặc commit file đó. Nếu đã có `.env`, chỉ sửa các dòng cần thiết. [Hướng dẫn kết nối thủ công của Neon](https://neon.com/docs/guides/vercel-manual).

```dotenv
DATABASE_URL=postgresql://USER:PASSWORD@YOUR_NEON_HOST/DATABASE?sslmode=require
DATABASE_NAMESPACE=sunglasses
CORS_ORIGINS=http://localhost:5173,http://127.0.0.1:5173
```

`DATABASE_URL` chọn chế độ Neon; khi không có biến này, chạy local vẫn dùng `data/db.json`. Trên Vercel, thiếu `DATABASE_URL` sẽ trả lỗi 503 thay vì ghi vào file tạm. `DATABASE_NAMESPACE` dài 1–80 ký tự, bắt đầu bằng chữ hoặc số, chỉ dùng chữ, số, `_` và `-`.

Tài khoản database cần quyền tạo bảng trong schema `public` khi khởi tạo, rồi đọc/ghi bảng `app_state`. Ứng dụng tạo bảng này khi cần; không sửa hoặc xóa các bảng đang có của bạn.

## Chọn dữ liệu khởi đầu

Nếu muốn giữ các sản phẩm, endpoint, response và rule đã sửa trên máy, dừng server local rồi import **trước** khi mở API bằng cấu hình Neon:

```sh
npm ci
npm run db:import -- data/db.json
```

Lệnh kiểm tra file JSON rồi tạo dữ liệu cho namespace chưa tồn tại. Nó không ghi đè namespace đã có và không thay đổi file local. Nếu đã chạy `db:init` hoặc gọi API khiến namespace được tạo từ seed, hãy chọn một namespace mới trong `.env` rồi import vào đó. Đặt cùng tên namespace này khi deploy Vercel để thấy đúng dữ liệu.

Nếu muốn bắt đầu bằng dữ liệu mẫu trong `seed/db.seed.json`, dùng:

```sh
npm ci
npm run db:init
```

`db:init` cũng kiểm tra kết nối thật và bảo toàn dữ liệu nếu namespace đã tồn tại. Có thể bỏ qua lệnh này vì request API đầu tiên sẽ tự khởi tạo namespace còn thiếu. Import hay khởi tạo chỉ cần làm một lần; không chạy import trong Build Command.

Sau đó chạy `npm start`, mở <http://localhost:3000/products> và <http://localhost:3000/admin/>. Khi `.env` trỏ tới Neon, mọi chỉnh sửa trong giao diện local tác động vào branch/namespace Neon đã chọn.

## Nhập thêm sản phẩm vào Neon đang dùng

Với file chứa **mảng sản phẩm** như `products_all.json`, dùng `products:import`. Lệnh này cập nhật namespace hiện tại; `db:import` ở trên dành cho toàn bộ database và chỉ nhận namespace chưa có dữ liệu.

Chạy kiểm tra trước; mặc định chưa nhập sản phẩm:

```sh
node --env-file-if-exists=.env scripts/import-products.js "path/to/products_all.json"
```

Kết quả cho biết số sản phẩm mới, thay đổi, giữ nguyên, các endpoint cần chuyển và `revision` hiện tại. Thay `REV` bằng revision vừa nhận để áp dụng đúng bản đã kiểm tra:

```sh
node --env-file-if-exists=.env scripts/import-products.js "path/to/products_all.json" --apply --expected-revision=REV
```

ID chưa có được thêm; ID trùng được thay bằng object tương ứng trong file. Sản phẩm ngoài các ID của file và các collection khác được giữ nguyên. Nếu thiếu `categoryId`, lệnh tìm danh mục theo slug: shape `Chữ nhật`/`Vuông` → `square-rectangle`, `Tròn` → `round`, còn lại → `aviator-other`. `categoryId` đã có trong file phải tham chiếu một danh mục hợp lệ.

Lệnh chuyển `GET /products` và `GET /products/:id` sang **Dữ liệu thật**, đồng thời tắt các endpoint GET tùy chỉnh có đường dẫn cố định trùng ID được nhập, ví dụ `/products/1`. Cấu hình response và lịch sử được giữ lại; mỗi cấu hình thay đổi có thêm bản lịch sử. Vì vậy cả 50 sản phẩm dùng chung `GET /products/:id`, không cần tạo 50 endpoint riêng.

Trước khi ghi, toàn bộ dữ liệu hiện tại được sao lưu tại `data/backups/products-*/before-import.json`, kèm revision trong `summary.json`. Nếu revision đã thay đổi, lệnh dừng để bạn chạy kiểm tra lại. Nhập lại cùng dữ liệu không ghi thêm khi không có thay đổi.

Để Vercel thấy ngay các sản phẩm này, dùng cùng `DATABASE_URL` và `DATABASE_NAMESPACE` với cấu hình `.env` đã chạy lệnh. Dữ liệu nằm trong Neon; không cần đẩy file sản phẩm hoặc bản sao lưu lên Git hay deploy lại để cập nhật dữ liệu.

## Kết nối GitHub với Vercel

1. Đẩy repository lên GitHub, gồm `app.js`, `vercel.json`, `package.json`, `package-lock.json`, `src/`, `seed/` và `public/`. `.env` và `data/db.json` được bỏ qua; không thêm chúng vào Git.
2. Trên Vercel chọn **Add New → Project**, import repository. Nếu repo chứa nhiều dự án, đặt **Root Directory** là thư mục chứa `package.json` và `vercel.json` của API này.
3. Chọn **Framework Preset: Express** và **Node.js Version: 22.x**. `vercel.json` đã chọn framework Express để không nhầm với Dockerfile. Dùng Install Command `npm ci`; giữ Build Command và Output Directory theo mặc định của Express, không đặt Output Directory thành `public`.
4. Thêm các biến môi trường bên dưới, đúng phạm vi Production/Preview, rồi chọn **Deploy**. Khi thay đổi biến môi trường của một bản đã deploy, thực hiện redeploy để bản mới nhận cấu hình.

Ứng dụng dùng root `app.js` xuất Express app và giữ các route như `/products`, không thêm tiền tố `/api`. Vercel phục vụ các file `public/` qua CDN; mã nguồn đã để giao diện và ảnh tại đó. [Tài liệu Express trên Vercel](https://vercel.com/docs/frameworks/backend/express).

| Biến | Production | Preview |
| --- | --- | --- |
| `DATABASE_URL` | Connection string của Neon branch production | Connection string của Neon branch preview |
| `DATABASE_NAMESPACE` | `sunglasses`, hoặc namespace đã import | Namespace riêng, ví dụ `sunglasses-preview` |
| `CORS_ORIGINS` | Origin HTTPS chính xác của frontend, ví dụ `https://shop.example.com` | Các origin frontend cần thử nghiệm |
| `NODE_ENV` | `production` | `production` |

Không cần đặt `PORT`, `HOST` hoặc `DB_FILE` trên Vercel. Origin CORS không có đường dẫn hoặc dấu `/` cuối. Admin cùng origin với API hoạt động mà không cần thêm domain của chính API vào danh sách này.

Có thể kết nối Neon qua Marketplace thay cho nhập URL thủ công; integration có thể cung cấp `DATABASE_URL` và tạo branch cho Preview. Với Neon đã có sẵn, chọn đúng account/project/branch hoặc tiếp tục dùng cấu hình thủ công ở trên. [Các lựa chọn integration của Neon](https://neon.com/docs/guides/vercel-overview).

## Tách Production và Preview

Nên cấp riêng Neon branch cho mỗi môi trường hoặc Git branch để thử nghiệm không sửa dữ liệu production. `DATABASE_NAMESPACE` tách các bộ dữ liệu trong cùng bảng, nhưng không thay thế quyền truy cập riêng của từng Neon branch.

Nếu không đặt `DATABASE_NAMESPACE`, Production/local dùng `sunglasses`; Vercel Preview dùng `sunglasses-preview`. Nhiều Preview dùng chung database URL và namespace vẫn nhìn thấy cùng dữ liệu. Muốn cách ly từng Preview, dùng branch riêng qua integration hoặc đặt URL/namespace riêng cho Git branch đó trong Vercel.

Không đặt connection string vào biến có tiền tố `VITE_` hoặc `NEXT_PUBLIC_`. Frontend chỉ cần:

```dotenv
VITE_API_BASE_URL=https://YOUR_PROJECT.vercel.app
```

## Mở giao diện và kiểm tra

Sau khi deploy thành công, thay `YOUR_PROJECT` bằng domain Vercel thực tế:

- `https://YOUR_PROJECT.vercel.app/health`: trả `{"status":"ok"}` khi database sẵn sàng.
- `https://YOUR_PROJECT.vercel.app/products`: danh sách sản phẩm.
- `https://YOUR_PROJECT.vercel.app/admin/`: Mock Studio. Vercel có thể chuyển sang `/admin/index.html` để tải đúng các file JS/CSS tương đối.
- `https://YOUR_PROJECT.vercel.app/admin/data.html`: quản trị dữ liệu thật và các trường schema.
- `https://YOUR_PROJECT.vercel.app/images/product-1-color-1-front.svg`: kiểm tra ảnh tĩnh.

Tạo một endpoint thử trong admin, thêm response/rule, rồi redeploy cùng code hoặc mở ở trình duyệt khác. Cấu hình phải còn nguyên khi URL Neon và namespace không đổi. Với một endpoint thử, gửi request khớp và không khớp điều kiện để kiểm tra response tương ứng.

Có thể chạy smoke test sau deploy:

```sh
node scripts/smoke.js https://YOUR_PROJECT.vercel.app
```

Lệnh này đọc health/products, tạo một category tạm rồi xóa nó. Nó có ghi dữ liệu thử vào namespace đang chọn.

## Dữ liệu được lưu như thế nào

Mỗi namespace là một hàng trong `public.app_state`, gồm trạng thái JSONB, revision và thời điểm cập nhật. JSONB chứa các collection thật, `adminSchema`, `mockStudio`, response, rule và lịch sử cấu hình. Việc thêm/sửa trường qua giao diện không cần thay đổi cấu trúc bảng SQL. Cơ chế kiểm tra revision giúp các instance Vercel không ghi đè thay đổi của nhau.

Seed chỉ được dùng khi namespace chưa tồn tại. Deploy lại, thay đổi seed trong Git hoặc server khởi động lại không reset dữ liệu. Request logs vẫn là bộ nhớ tạm, tối đa theo từng instance; chúng có thể khác nhau giữa các request và mất khi instance dừng. Lịch sử cấu hình endpoint được lưu trong Neon.

Đây vẫn là ứng dụng demo công khai có quyền ghi, chưa có đăng nhập hoặc phân quyền. Chỉ sử dụng dữ liệu demo khi mở API và trang admin lên Internet. Dữ liệu được lưu thành một tài liệu JSON cho mỗi namespace, phù hợp dự án nhỏ; mô hình này chưa phải backend thương mại với tồn kho và thanh toán.

## Xử lý lỗi

| Hiện tượng | Cách kiểm tra |
| --- | --- |
| API trả 503 | Đặt `DATABASE_URL` cho đúng environment, kiểm tra Neon branch và quyền truy cập, rồi redeploy; xem Vercel Runtime Logs |
| Giao diện có nhưng không tải được endpoint | File tĩnh được phục vụ độc lập; kiểm tra API `/health` và cấu hình database |
| Import báo namespace đã tồn tại | Chọn namespace mới hoặc dùng dữ liệu hiện có; lệnh không hỗ trợ ghi đè |
| Deploy lại thấy dữ liệu khác | Kiểm tra Neon branch, database và `DATABASE_NAMESPACE` giữa các deployment |
| Frontend bị CORS | Thêm chính xác origin frontend vào `CORS_ORIGINS`, rồi redeploy |
| CSS/JS không tải | Mở `/admin/index.html`, kiểm tra Root Directory và các file trong `public/admin/` đã được commit |
| Logs trống sau redeploy | Logs chỉ nằm trong bộ nhớ của instance; dữ liệu, rule và lịch sử vẫn ở Neon |

Cấu hình và quy trình deploy đã được chuẩn bị trong repository. Việc tạo project Vercel, đặt secret và xuất bản deployment cần thực hiện trong tài khoản của bạn; tài liệu này không khẳng định đã có bản deploy công khai.
