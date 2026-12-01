# Mock Studio và quản trị dữ liệu trên trình duyệt

Chạy `npm start`, sau đó mở **<http://localhost:3000/admin/>** để dùng Mock Studio. Giao diện gồm danh sách endpoint, trình chỉnh sửa JSON response và khung gọi thử API. Trang quản lý bản ghi và cấu trúc trường nằm tại **<http://localhost:3000/admin/data.html>**, cũng có thể mở bằng mục **Dữ liệu** trong thanh điều hướng. Hai giao diện được phục vụ cùng API nên không cần cài frontend hay cấu hình thêm CORS.

## Tạo endpoint và sửa JSON response

1. Bấm **+ (Tạo endpoint)**, nhập tên, chọn HTTP method và đường dẫn, ví dụ `GET /mock/products/:id`.
2. Sửa toàn bộ JSON hoặc response template trong tab **Body**. Có thể thêm, đổi tên hoặc xóa trường, dùng object, array, chuỗi, số, boolean hoặc `null`.
3. Đặt HTTP status và delay từ **0 đến 10000 ms**. Status hỗ trợ 200–599; HEAD và status 204/205/304 không gửi body theo quy tắc HTTP.
4. Trong tab **Headers**, nhập một JSON object, ví dụ `{ "X-Demo": "sunglasses" }`. Tối đa 20 header, giá trị phải là chuỗi. Content-Type được cố định là JSON; các header hệ thống như CORS, Content-Length, Set-Cookie và Connection không thể ghi đè.
5. Chờ trạng thái **Đã lưu**, hoặc bấm **Lưu thay đổi** / **Ctrl+S** (macOS: **Cmd+S**).
6. Trong khung gọi thử, thay `:id` bằng giá trị cụ thể, ví dụ `/mock/products/12`, rồi gửi request để xem status, thời gian, body và headers thực tế.

Các thay đổi hợp lệ tự lưu sau **800 ms** kể từ lần chỉnh sửa cuối. JSON hoặc cấu hình không hợp lệ hiển thị lỗi và giữ nguyên phiên bản đã lưu trên máy chủ. Nút định dạng giúp thụt lề JSON. Bạn có thể tìm endpoint theo method, đường dẫn hoặc tên, sao chép URL và nhân bản endpoint.

Ví dụ body cho `GET /mock/products/:id`:

```json
{
  "id": "{{params.id}}",
  "name": "{{query.name}}",
  "inStock": true,
  "labels": ["new", "summer"]
}
```

Gọi `/mock/products/12?name=Classic` trả `id` là chuỗi `"12"` và `name` là `"Classic"`. Đường dẫn hỗ trợ các đoạn chữ, số, `_`, `-` và tham số dạng `:id`; nhập query ở URL gọi thử thay vì trong định nghĩa path.

## Response template lấy dữ liệu từ request

Trong tab **Body**, có thể dán trực tiếp template sau cho một endpoint `POST`, hoặc chuyển `POST /reviews` sang **Mock response**:

```text
{
  "id": 104,
  "productId": {{body.productId}},
  "userName": "{{body.userName}}",
  "rating": {{body.rating}},
  "title": "{{body.title}}",
  "comment": "{{body.comment}}",
  "color": "{{body.color}}",
  "size": "{{body.size}}",
  "images": [],
  "createdAt": "{{body.createdAt}}"
}
```

Đây là **template**, chưa phải JSON tĩnh hợp lệ khi còn placeholder không có dấu ngoặc kép. Giao diện tự nhận diện JSON/template; nút **Định dạng** giữ nguyên placeholder. Template hợp lệ dùng cùng cơ chế tự lưu, **Ctrl+S**, nhiều response và **History**. Lịch sử và nguồn template được giữ trong file local hoặc Neon như các cấu hình khác.

| Cú pháp | Kết quả |
| --- | --- |
| `{{body.productId}}` | Lấy từ request JSON, giữ kiểu số/boolean/object/array/chuỗi/`null` |
| `"{{body.userName}}"` | Luôn tạo chuỗi; dấu nháy, dấu gạch chéo và xuống dòng được escape an toàn |
| `{{body.user.rating}}`, `{{body.items[0].id}}` | Đọc thuộc tính lồng nhau hoặc phần tử mảng |
| `"{{params.id}}"`, `"{{query.name}}"` | Đọc tham số đường dẫn hoặc query string |
| `{{body.missing}}` / `"{{body.missing}}"` | Thuộc tính thiếu lần lượt thành `null` / chuỗi rỗng `""` |

Ví dụ gửi request `{"productId":8,"rating":4.5,"userName":"Mai"}`: response có `productId: 8`, `rating: 4.5` đúng kiểu số và `userName: "Mai"`. Các trường chuỗi còn thiếu thành chuỗi rỗng. `id: 104` và `images: []` giữ nguyên theo template; API không tự tạo ID hoặc thời gian. Muốn có `createdAt`, frontend cần gửi trường đó. Placeholder được thay một lần; nội dung request chứa `{{...}}` được giữ nguyên, không chạy tiếp như một template.

Nguồn được hỗ trợ là `body`, `params`, `query`, kể cả `{{body}}` để trả toàn bộ request JSON. Placeholder chỉ nằm ở giá trị; tên khóa object vẫn là chuỗi JSON cố định. Không hỗ trợ biểu thức JavaScript, gọi hàm hay truy cập `constructor`, `prototype`, `__proto__`. Template tối đa **256 KiB**, **2000 placeholder**, độ sâu JSON **100** và đường dẫn placeholder **500 ký tự**. Template lỗi bị từ chối trước khi ghi, giữ nguyên bản đã lưu.

Qua API quản trị, response thông thường vẫn dùng `body`. Để gửi nguồn có placeholder không có dấu ngoặc kép, thêm trường tùy chọn `bodyTemplate` là chuỗi và đặt `body: null`. Ví dụ một phần tử trong mảng `responses` khi tạo/cập nhật endpoint:

```json
{
  "id": "created",
  "name": "Created review",
  "status": 201,
  "headers": {},
  "body": null,
  "bodyTemplate": "{\"productId\": {{body.productId}}, \"rating\": {{body.rating}}, \"userName\": \"{{body.userName}}\"}"
}
```

`bodyTemplate` được ưu tiên khi có mặt. Muốn trở lại JSON tĩnh, bỏ trường này và gửi `body` mới. Các response JSON cũ vẫn hoạt động và có thể dùng placeholder trong chuỗi, ví dụ `{"name":"{{body.userName}}"}`. Request khớp rule cũng được dựng response từ template đã chọn.

## Cài đặt rule cho response

Giao diện sử dụng nền tối. Trong một endpoint ở chế độ **Mock response**, giữ một response làm mặc định rồi chọn hoặc tạo response khác cho tình huống có điều kiện.

1. Chọn response muốn trả khi request khớp, mở tab **Rules** và bấm **Tạo rule**.
2. Đặt tên rule. Chọn **AND** nếu mọi điều kiện cần đúng, hoặc **OR** nếu chỉ cần một điều kiện đúng.
3. Chọn **Source**, **Property**, **Comparator** và **Value**. Ví dụ: **Body → user.name → Equal → Michael Scott**.
4. Dùng **Add condition** để thêm điều kiện và **Add group** để lồng nhóm AND/OR. Khung xem trước mô tả điều kiện đang soạn.
5. Tạo/lưu rule, chờ endpoint báo đã lưu, rồi thử request trong **API Playground**.

Ví dụ: tạo response mặc định có body `{"message":"Hello"}`, response thứ hai có body `{"message":"Hello Michael"}`, rồi gắn rule **Body/user.name/Equal/Michael Scott** cho response thứ hai. Gửi `POST` với body `{"user":{"name":"Michael Scott"}}` nhận response thứ hai; tên khác nhận response mặc định.

| Source | Property mẫu | Dữ liệu được kiểm tra |
| --- | --- | --- |
| Body | `user.name`, `items[0].sku` | Thuộc tính trong request JSON |
| Query String | `status` | `?status=active` trong URL |
| URL parameter | `id` | Giá trị `:id` trong path endpoint |
| Header | `X-Team` | Header request, tên header không phân biệt hoa/thường |
| JSON path | `$.user.name`, `$.items[*].sku` | Truy vấn JSONPath trên request JSON |
| XML tag | `name` | Nội dung phần tử trong request XML |
| XPath | `/user/name`, `//user/@id` | Giá trị được chọn trong request XML |

Comparator gồm Equal, Distinct, Includes, Contains, Does not contain, Starts with, Ends with, Matches regex, các so sánh số và kiểm tra tồn tại. Regex sử dụng RE2, không hỗ trợ backreference hoặc lookaround. JSONPath hỗ trợ thuộc tính, chỉ số, wildcard và recursive descent; không chạy biểu thức JavaScript hay filter. XPath hỗ trợ đường dẫn, thuộc tính, `text()`, chỉ số và predicate so sánh giá trị. XML có DTD/entity bị từ chối; XML lỗi không làm điều kiện khớp.

Mỗi response có tối đa 10 rule. Nhóm gốc ở độ sâu 1 và có thể lồng đến độ sâu 4; mỗi endpoint có tối đa 50 điều kiện. Có thể sửa, bật/tắt hoặc xóa rule. Nhiều rule trên cùng response được kết hợp theo OR. Khi nhiều response cùng khớp, API chọn response xuất hiện trước trong danh sách cấu hình; response mặc định luôn là phương án dự phòng và không cần rule. Chế độ **Live** không áp dụng rule.

Giá trị so sánh được nhập dưới dạng chuỗi; số, boolean và `null` trong request có dạng chuỗi tương ứng khi so sánh Equal. Chuỗi rỗng, `false` và `0` vẫn là giá trị tồn tại; một thuộc tính thiếu chỉ khớp **Does not exist**. **Includes** kiểm tra thành viên của mảng hoặc chuỗi con; **Contains** kiểm tra chuỗi con. So sánh số chỉ nhận giá trị số hữu hạn. Điều kiện body/JSONPath/XML chỉ xét body tối đa 100 KiB; XML tối đa 3000 node và truy vấn chọn tối đa 500 giá trị. Request XML/text lớn hơn giới hạn parser trả 413.

Khung gọi thử cho phép nhập header dạng JSON, chọn Content-Type JSON/XML/text và nhập body tương ứng. Có thể kiểm tra nguồn Query String bằng URL gọi thử, ví dụ `/users/42?status=active`. Rule được lưu cùng response trong Neon khi có `DATABASE_URL`, hoặc trong `db.json` ở chế độ file local; cấu hình và lịch sử được giữ sau khi khởi động lại API.

## Nhiều response, lịch sử và nhật ký

Một endpoint chứa **1–20 response**. Dùng nút thêm response để đặt tên và status, rồi chỉnh body/headers riêng. Chọn **Dùng mặc định** để xác định response mà mọi request đến endpoint sẽ nhận; dấu sao trong danh sách đánh dấu response mặc định. Việc chọn một response để chỉnh sửa không tự thay đổi response mặc định. Không thể xóa response cuối cùng.

Tab **History (Lịch sử)** giữ tối đa **10 cấu hình trước đó** cho từng endpoint, gồm body, headers, các response và cấu hình endpoint. **Khôi phục** lưu cấu hình được chọn thành phiên bản mới. Nếu một trình duyệt khác đã cập nhật endpoint, lần lưu với revision cũ trả 409; tải lại endpoint rồi thực hiện lại thay đổi.

Tab **Logs (Nhật ký)** hiển thị tối đa **50 request gần nhất của endpoint**, lấy từ bộ nhớ chung tối đa **200 request**. Nhật ký chứa method, path, status, thời gian và chế độ; không lưu request body, query hay header xác thực. Bấm làm mới để lấy các request vừa gọi từ frontend. Nhật ký bị xóa khi tiến trình API khởi động lại; cấu hình endpoint và lịch sử vẫn được lưu trên đĩa.

## Endpoint gốc: Live và Mock response

Mock Studio có sẵn **30 endpoint** của năm tài nguyên `products`, `categories`, `banners`, `reviews`, `orders`. Chúng bắt đầu ở chế độ **Live**, nên tìm kiếm, lọc, phân trang, kiểm tra dữ liệu và CRUD của JSON Server tiếp tục hoạt động. Method và path của endpoint gốc được khóa; hãy nhân bản hoặc tạo endpoint mới để dùng đường dẫn khác.

Bấm **Chỉnh JSON response** hoặc chuyển chế độ sang **Mock response** để trả response do bạn soạn. Response mock được dựng từ JSON/template và dữ liệu request; nó không tự lọc danh sách, tìm bản ghi theo ID hay tạo dữ liệu như Live. Các request POST/PUT/PATCH/DELETE ở chế độ Mock chỉ trả response đã cấu hình, không thay đổi các bản ghi trong database.

Chuyển lại **Live** hoặc tắt cấu hình mock để dùng JSON Server gốc. Nút xóa/khôi phục trên endpoint gốc xóa cấu hình mock cùng lịch sử của endpoint đó rồi đưa nó về Live; không xóa dữ liệu tài nguyên. Với endpoint tùy chỉnh, nút xóa loại bỏ endpoint cùng các response của nó. Tắt endpoint tùy chỉnh khiến đường dẫn đó không còn được endpoint này phục vụ.

Khi gọi thử một request ghi ở chế độ Live, dữ liệu thật sẽ thay đổi như khi frontend gọi REST API. Trang Dữ liệu sử dụng đường dẫn quản trị riêng để luôn đọc và sửa các bản ghi thật, kể cả khi `/products` hoặc endpoint công khai khác đang trả response mock. Các thay đổi bản ghi không tự thay đổi body response mock đã lưu; sửa body đó trong Mock Studio nếu muốn cập nhật.

## Quản lý bản ghi

Mở **<http://localhost:3000/admin/data.html>**, chọn Sản phẩm, Danh mục, Banner, Đánh giá hoặc Đơn hàng trong thanh bên. Bạn có thể tìm kiếm, xem các trang dữ liệu, tạo bản ghi từ mẫu, nhân đôi, sửa hoặc xóa bản ghi. Có thể chỉnh JSON trực tiếp cho các trường lồng nhau như `colors`, `variants` và `descriptionSections`.

Nút lưu gửi dữ liệu qua chính REST API, nên vẫn kiểm tra giá, kiểu dữ liệu, danh mục, biến thể và tổng tiền đơn hàng. Dữ liệu không hợp lệ sẽ hiển thị lỗi và không được lưu. Không thể đổi ID của bản ghi hiện có. Danh mục đang được sản phẩm sử dụng không thể xóa.

## Thêm trường JSON

1. Chọn tài nguyên, ví dụ **Sản phẩm**.
2. Mở tab **Cấu trúc**.
3. Thêm trường tên `brand`, kiểu `string`, chọn bắt buộc nếu cần.
4. Đặt giá trị mặc định, ví dụ chuỗi `Demo Brand` (trong ô JSON phải là `"Demo Brand"`).
5. Lưu cấu trúc.

Các bản ghi chưa có `brand` sẽ nhận giá trị mặc định. Giá trị đã có, kể cả `false`, `0` và chuỗi rỗng, được giữ nguyên. Bản ghi mới cũng nhận mặc định nếu thiếu trường đó.

Các kiểu được hỗ trợ: `string`, `number`, `integer`, `boolean`, `array`, `object`, `datetime`. Ví dụ giá trị mặc định ở dạng JSON:

| Kiểu | Giá trị mẫu |
| --- | --- |
| string | `"Demo Brand"` |
| integer / number | `10` / `1.5` |
| boolean | `false` |
| array | `[]` |
| object | `{}` |
| datetime | `"2026-11-30T08:00:00.000Z"` |

Tên trường dùng camelCase, ví dụ `discountPercent`, không có khoảng trắng hoặc dấu gạch ngang. Không dùng tên đặc biệt như `constructor`, `prototype`, `__proto__`.

## Đổi tên, đổi kiểu và xóa trường

Các trường tùy chỉnh có thể đổi tên hoặc xóa trong tab Cấu trúc. Lưu cấu trúc sẽ đổi tên/xóa thuộc tính tương ứng trên tất cả bản ghi của tài nguyên. Kiểm tra thay đổi trước khi lưu và xuất bản sao dữ liệu nếu muốn giữ lại giá trị bị xóa.

Đổi kiểu dữ liệu không tự ép kiểu. Ví dụ, nếu `brand` đang chứa chuỗi, đổi sang `integer` sẽ bị từ chối đến khi dữ liệu phù hợp. Thêm trường bắt buộc vào tài nguyên có dữ liệu cần giá trị mặc định hợp lệ, hoặc mọi bản ghi đã có giá trị đúng kiểu.

Các trường hệ thống hiển thị khóa để giữ tương thích với website bán kính: `id`, `name`, `price`, `colors`, `variants` và các trường bắt buộc khác. Bạn vẫn sửa **giá trị** của chúng trong bản ghi; khóa chỉ bảo vệ **định nghĩa cấu trúc**.

Sau lần lưu cấu trúc đầu tiên của một tài nguyên, các POST/PUT/PATCH chỉ chấp nhận những trường đã khai báo. Muốn thêm thuộc tính mới qua API, khai báo nó trong tab Cấu trúc trước. Trường đã xóa không thể vô tình xuất hiện lại qua một biểu mẫu JSON cũ.

## Lưu trữ và triển khai

Dữ liệu, cấu trúc tùy chỉnh và cấu hình mock được lưu trong Neon PostgreSQL khi đặt `DATABASE_URL`; khi không có biến này ở local, ứng dụng dùng runtime `DB_FILE` (`data/db.json`). Khóa nội bộ `adminSchema` lưu cấu trúc trường; `mockStudio` lưu endpoint, các response và lịch sử. Cấu hình được phục hồi sau khi khởi động lại. Ở chế độ Neon, mỗi request đọc snapshot mới và kiểm tra revision khi lưu; nếu request khác đã ghi trước, API trả 409 để bạn tải lại rồi thử lại. API chỉ báo lưu thành công sau khi PostgreSQL xác nhận. Chế độ file thay file nguyên khối khi lưu schema/endpoint. Các khóa nội bộ không có resource REST công khai `/adminSchema`, `/mockStudio` hay `/db` để đọc/ghi toàn bộ database.

Deploy Vercel dùng Neon, không cần volume hoặc file JSON có thể ghi. Xem [hướng dẫn Vercel + Neon](vercel-neon.md) để import dữ liệu local, đặt secret và tách môi trường Preview/Production. Request logs vẫn nằm trong bộ nhớ từng instance, nên có thể mất hoặc khác nhau giữa các instance Vercel; lịch sử cấu hình được lưu bền vững trong Neon.

Nếu cấu trúc đã được một trình duyệt khác thay đổi, lưu với revision cũ trả 409. Tải lại cấu trúc rồi thực hiện lại thay đổi để tránh ghi đè phiên bản mới hơn.

Nếu dùng chế độ file trên Northflank, cấu trúc, endpoint và dữ liệu chỉ bền vững khi `DB_FILE=/data/db.json` nằm trên volume thật; giữ một replica. `npm run db:reset -- --confirm` chỉ áp dụng file local trong môi trường phát triển, sau khi tạo bản sao lưu. Lệnh từ chối khi đang cấu hình Neon; muốn bộ dữ liệu Neon mới, chọn một `DATABASE_NAMESPACE` chưa dùng.

Giao diện này sử dụng API demo công khai, **chưa có đăng nhập hay phân quyền**. Ai truy cập được API có thể sửa dữ liệu, cấu trúc và endpoint mock; không nhập thông tin thật hoặc dữ liệu thanh toán. CORS không thay thế xác thực. Không dùng cấu hình này như trang quản trị thương mại thực tế.

## API quản trị

| Phương thức | Đường dẫn | Mục đích |
| --- | --- | --- |
| GET | `/admin-api/mock/endpoints` | Danh sách endpoint và số response/lịch sử, không kèm toàn bộ body |
| POST | `/admin-api/mock/endpoints` | Tạo endpoint mock |
| GET | `/admin-api/mock/endpoints/:id` | Toàn bộ cấu hình, response và lịch sử của endpoint |
| PUT | `/admin-api/mock/endpoints/:id` | Lưu cấu hình endpoint với revision hiện tại |
| DELETE | `/admin-api/mock/endpoints/:id` | Xóa endpoint tùy chỉnh hoặc khôi phục endpoint gốc |
| GET | `/admin-api/mock/logs/:id` | Tối đa 50 request gần nhất của endpoint |
| GET | `/admin-api/mock/rules/catalog` | Nguồn, comparator, giới hạn và cú pháp rule được hỗ trợ |
| POST | `/admin-api/mock/rules/validate` | Kiểm tra `{rules:[...]}` hoặc `{endpoint:{...}}` mà không ghi dữ liệu |
| GET, POST | `/admin-api/data/:resource` | Đọc/tạo bản ghi thật, không qua response mock |
| GET, PUT, PATCH, DELETE | `/admin-api/data/:resource/:id` | Đọc/sửa/xóa bản ghi thật, không qua response mock |
| GET | `/admin-api/resources` | Danh sách tài nguyên, nhãn và số bản ghi |
| GET | `/admin-api/schema/:resource` | Các trường, khóa hệ thống và revision |
| PUT | `/admin-api/schema/:resource` | Lưu cấu trúc và cập nhật dữ liệu hiện có |
| GET | `/admin-api/template/:resource` | JSON mẫu để tạo bản ghi |

PUT cấu trúc nhận `{ "revision": 0, "fields": [...] }`, gồm đầy đủ các trường hệ thống và tùy chỉnh. Đổi tên trường tùy chỉnh bằng `previousName` trong định nghĩa mới; bỏ trường tùy chỉnh khỏi mảng để xóa. Bản ghi tiếp tục dùng `/products`, `/categories`, `/banners`, `/reviews`, `/orders` với CRUD bình thường ở chế độ Live.

## Kiểm thử

`npm test` kiểm tra API, cấu trúc và Mock Studio trên các bản database tạm, không thay đổi dữ liệu bạn đang dùng. Có thể kiểm tra giao diện bằng Edge/Chrome đã cài trên máy, ví dụ trong PowerShell:

```powershell
npm run test:browser -- 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
```

Lệnh này mở trình duyệt ẩn với profile và database riêng để kiểm tra hai giao diện, gồm chỉnh/gọi endpoint mock, CRUD dữ liệu, lỗi JSON, cấu trúc trường và bố cục máy tính/điện thoại. Dùng `npm run test:browser:neon -- 'PATH_TO_BROWSER'` để chạy cùng luồng với PostgreSQL/PGlite tạm qua adapter Neon; lệnh không dùng database Neon thật. Ảnh kiểm tra dữ liệu nằm trong `data/admin-desktop.png` và `data/admin-mobile.png`; ảnh Mock Studio nằm trong `data/studio-desktop.png` và `data/studio-mobile.png`.
