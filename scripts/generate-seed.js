'use strict';

// Rebuild the committed seed and original SVG illustrations; never touches data/.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const assets = path.join(root, 'public', 'images');
fs.mkdirSync(assets, { recursive: true });
fs.mkdirSync(path.join(root, 'seed'), { recursive: true });
const xml = (value) => String(value).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]);

function frame(shape, color) {
  const style = `fill="url(#lens)" stroke="${color}" stroke-width="17"`;
  let lenses;
  if (shape === 'round') {
    lenses = `<circle cx="390" cy="350" r="118" ${style}/><circle cx="770" cy="350" r="118" ${style}/>`;
  } else if (shape === 'aviator') {
    lenses = `<path d="M270 265Q390 245 510 275Q540 350 480 430Q400 500 320 425Q265 365 270 265Z" ${style}/><path d="M650 275Q770 245 890 265Q895 365 840 425Q760 500 680 430Q620 350 650 275Z" ${style}/><path d="M510 270H650" stroke="${color}" stroke-width="12"/>`;
  } else {
    lenses = `<path d="M270 270Q390 250 510 273L495 410Q490 440 450 443H330Q290 440 285 410Z" ${style}/><path d="M650 273Q770 250 890 270L875 410Q870 440 830 443H710Q670 440 665 410Z" ${style}/>`;
  }
  return `<path d="M275 287L160 255M885 287L1000 255M510 300Q580 270 650 300" fill="none" stroke="${color}" stroke-width="20" stroke-linecap="round"/>${lenses}<path d="M318 292Q390 275 453 292M698 292Q770 275 833 292" fill="none" stroke="white" opacity=".45" stroke-width="9" stroke-linecap="round"/>`;
}

function svg(title, subtitle, shape, color, view = 'front', banner = false) {
  const transform = banner ? 'translate(520,80) scale(.72)' : ({ front: 'translate(20,0)', angle: 'translate(120,60) skewX(-12) rotate(-7 580 350) scale(.95)', detail: 'translate(-370,-160) scale(1.75)' })[view];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${banner ? 1600 : 1200}" height="800" viewBox="0 0 ${banner ? 1600 : 1200} 800" role="img" aria-labelledby="title desc">
<title id="title">${xml(title)} — ${xml(subtitle)}</title><desc id="desc">PLACEHOLDER - DEMO. Hình minh họa SVG, không phải ảnh chụp sản phẩm thực tế.</desc>
<defs><linearGradient id="bg" x2="1" y2="1"><stop stop-color="#faf8f3"/><stop offset="1" stop-color="#d9dfd6"/></linearGradient><linearGradient id="lens" x2="0" y2="1"><stop stop-color="#54636b"/><stop offset="1" stop-color="#aeb7ad"/></linearGradient><clipPath id="art"><rect x="60" y="140" width="${banner ? 1500 : 1080}" height="460" rx="25"/></clipPath></defs>
<rect width="100%" height="100%" fill="url(#bg)"/><text x="70" y="82" font-family="Arial,sans-serif" font-size="22" letter-spacing="4" fill="#67675d">PLACEHOLDER - DEMO</text>
<g clip-path="url(#art)"><g transform="${transform}"><ellipse cx="580" cy="510" rx="340" ry="25" fill="#747c6b" opacity=".15"/>${frame(shape, color)}</g></g>
<text x="70" y="690" font-family="Arial,sans-serif" font-size="38" font-weight="bold" fill="#2c302b">${xml(title)}</text><text x="70" y="742" font-family="Arial,sans-serif" font-size="23" fill="#585f54">${xml(subtitle)}</text></svg>\n`;
}

function image(filename, content) {
  fs.writeFileSync(path.join(assets, filename), content, 'utf8');
  return `/images/${filename}`;
}

// ID, name, price, featured, best seller, new, category, short copy, design copy, styling copy, palette.
const definitions = [
  [1, 'Classic Black', 450000, true, true, false, 1, 'Gọng vuông đen gọn gàng, dễ kết hợp trong nhịp sống hằng ngày.', 'Classic Black bắt đầu từ dáng vuông quen thuộc với phần viền rõ ràng. Bảng màu tối giản giúp tổng thể trang phục thêm mạch lạc.', 'Thử phối với áo thun trơn, sơ mi sáng màu hoặc blazer. Xám đá là một lựa chọn khác khi bạn muốn thay đổi sắc đen quen thuộc.', [['Đen than', '#24262B'], ['Xám đá', '#747A80']]],
  [2, 'Round Honey', 390000, true, false, true, 2, 'Dáng tròn và tông mật ong ấm áp cho những buổi dạo phố.', 'Round Honey kết hợp đường tròn đều với sắc nâu vàng. Phom mềm tạo điểm nhấn cho những bộ đồ có nhiều đường thẳng.', 'Áo linen và quần màu kem là gợi ý phối cùng Round Honey. Nâu trà mang lại sắc độ trầm hơn trong cùng một kiểu dáng.', [['Mật ong', '#B77A35'], ['Nâu trà', '#76523D']]],
  [3, 'Aviator Gold', 590000, true, true, false, 3, 'Phom phi công màu vàng dịu, gợi tinh thần cổ điển.', 'Aviator Gold dùng dáng giọt nước và chi tiết cầu ngang trong hình minh họa. Vàng champagne làm nổi bật bố cục thanh thoát của mẫu kính.', 'Sơ mi trắng hoặc áo khoác màu cát giúp tổng thể sáng và thoáng. Phiên bản bạc phù hợp với những bản phối thiên về tông lạnh.', [['Vàng champagne', '#B59A57'], ['Bạc nhạt', '#A6ADB2']]],
  [4, 'Urban Olive', 490000, true, true, false, 1, 'Dáng chữ nhật tông olive dành cho những bản phối thành thị.', 'Urban Olive kết hợp đường viền dứt khoát với sắc lá trầm. Phom gọng trở thành điểm màu vừa phải trong bộ trang phục.', 'Áo khoác kaki và denim sáng màu là gợi ý phù hợp. Chọn xanh rêu cho sắc độ trầm hoặc olive để thêm chút ấm áp.', [['Olive', '#74784D'], ['Xanh rêu', '#4F6352']]],
  [5, 'Round Noir', 420000, true, false, true, 2, 'Dáng tròn màu trầm cho những trang phục mang hơi hướng nghệ thuật.', 'Round Noir giữ đường viền tròn rõ nét và bảng màu tiết chế. Dáng mềm cùng sắc tối tạo điểm nhấn cho trang phục tối giản.', 'Thử cùng áo cổ lọ, sơ mi kẻ hoặc cardigan. Nâu espresso đem lại một thay đổi ấm áp bên cạnh đen mực.', [['Đen mực', '#28292C'], ['Nâu espresso', '#4C3830']]],
  [6, 'Everyday Black', 350000, true, false, true, 1, 'Một dáng chữ nhật đơn giản cho bộ phụ kiện hằng ngày.', 'Everyday Black tập trung vào hình khối quen thuộc và viền gọng đều. Hai tông trung tính giúp bạn dễ thử nhiều cách kết hợp.', 'Từ áo polo đến áo thun, mẫu kính đi cùng nhiều trang phục thường ngày. Xám khói mang một sắc độ mềm hơn cho bản phối.', [['Đen cơ bản', '#222326'], ['Xám khói', '#6A6B6D']]],
  [7, 'Vintage Amber', 460000, false, true, false, 1, 'Sắc hổ phách trên phom vuông mang một chút hoài niệm.', 'Vintage Amber lấy cảm hứng từ bảng màu ảnh phim. Đường nét vuông gọn nhường chỗ cho sắc hổ phách trở thành điểm nhấn chính.', 'Áo màu ngà, denim đậm và khăn họa tiết nhỏ là những gợi ý kết hợp. Nâu gỗ giữ tinh thần cổ điển ở một sắc độ đằm hơn.', [['Hổ phách', '#AB7038'], ['Nâu gỗ', '#684B36']]],
  [8, 'Pilot Sunset', 650000, false, true, true, 3, 'Dáng phi công sắc đồng gợi không khí chiều cuối tuần.', 'Pilot Sunset diễn giải phom giọt nước bằng màu lấy cảm hứng từ ánh chiều. Cầu ngang tạo nên nét nhận diện rõ trong bộ ảnh minh họa.', 'Áo khoác denim và sơ mi màu đất phù hợp với Pilot Sunset. Đổi sang nâu đỏ khi bạn muốn bảng màu trầm hơn.', [['Đồng hoàng hôn', '#A46E4D'], ['Nâu đỏ', '#795044']]],
  [9, 'Weekend Green', 410000, false, true, true, 1, 'Bảng màu xanh thư giãn cho những buổi cà phê cuối tuần.', 'Weekend Green giữ phom chữ nhật cùng hai sắc xanh khác nhau. Mẫu kính tạo một điểm màu vừa phải trong trang phục đơn giản.', 'Áo trắng, quần be và mũ vải là một bản phối dễ bắt đầu. Xanh thông hướng đến tổng thể sâu và dịu hơn xanh lá.', [['Xanh lá', '#648064'], ['Xanh thông', '#345A4C']]],
  [10, 'Minimal Round', 380000, false, false, true, 2, 'Đường tròn giản dị cho một phong cách tiết chế.', 'Minimal Round lược bớt chi tiết trang trí để tập trung vào dáng tròn cân đối. Xám sương và nâu nhạt giữ bảng màu nhẹ nhàng.', 'Áo một màu và phụ kiện nhỏ giúp giữ nhịp điệu tối giản. Chọn màu gọng theo sắc độ gần với những món đồ bạn thường mặc.', [['Xám sương', '#858B8A'], ['Nâu nhạt', '#9A806A']]],
  [11, 'Metro Tortoise', 520000, false, true, false, 1, 'Dáng vuông tông nâu cho những bản phối đi làm cổ điển.', 'Metro Tortoise khai thác sắc nâu ấm và tỷ lệ gọng vuông rõ ràng. Hình minh họa dùng màu đặc, không mô phỏng vân chất liệu thực tế.', 'Sơ mi xanh nhạt hoặc áo khoác than giúp tông nâu nổi bật. Ba màu mang những nhịp sáng tối khác nhau cho cùng một phom.', [['Nâu hạt dẻ', '#77513B'], ['Caramel', '#B1824D'], ['Nâu cacao', '#554038']]],
  [12, 'Coast Sand', 430000, true, false, true, 1, 'Tông cát sáng lấy cảm hứng từ những ngày ven biển.', 'Coast Sand kết hợp sắc be và nâu cát với đường viền chữ nhật rõ. Thiết kế giữ được điểm nhấn trên nền trang phục sáng.', 'Áo sọc xanh trắng hoặc quần short kem đi cùng tinh thần của Coast Sand. Cát vàng thêm độ ấm cho một bản phối nghỉ dưỡng.', [['Be cát', '#BBA788'], ['Cát vàng', '#AE9369']]],
  [13, 'Dusk Crystal', 470000, false, false, true, 1, 'Sắc xám tím gợi chạng vạng trên một phom kính hiện đại.', 'Dusk Crystal tạo nét riêng bằng xám pha tím và xanh lạnh. Tên bộ sưu tập gợi cảm hứng màu sắc, không phải thông tin vật liệu.', 'Áo xám nhạt hoặc xanh bụi nối tiếp tinh thần dịu màu. Tím khói là một điểm bắt đầu thú vị khi bạn muốn tổng thể có chiều sâu.', [['Tím khói', '#80758B'], ['Xám pha lê', '#949DAB']]],
  [14, 'Avenue Slate', 550000, false, true, false, 1, 'Bảng màu đá phiến cho những trang phục có đường cắt gọn.', 'Avenue Slate mang dáng chữ nhật với hai sắc xám lạnh. Bố cục thiết kế hướng đến sự mạch lạc của các trang phục đơn giản.', 'Áo navy và sơ mi trắng là những gợi ý phối cùng. Đá phiến tạo điểm tối, trong khi xám thép làm tổng thể sáng hơn.', [['Đá phiến', '#4C5963'], ['Xám thép', '#7A858D']]],
  [15, 'Heritage Walnut', 560000, true, false, false, 1, 'Bảng màu óc chó trầm ấm gợi phong cách truyền thống.', 'Heritage Walnut lấy sắc nâu làm trung tâm và giữ viền gọng có trật tự. Ba màu giúp bạn thử những sắc độ gần nhau trên cùng phom vuông.', 'Áo len mỏng và sơ mi ngà phù hợp với tông óc chó. Chọn nâu quế để tăng cảm giác ấm, hoặc nâu đất cho một sắc độ dịu hơn.', [['Nâu óc chó', '#5D4438'], ['Nâu quế', '#93694B'], ['Nâu đất', '#796052']]],
  [16, 'Riviera Cream', 480000, false, false, true, 1, 'Gọng màu kem cho những bản phối nghỉ dưỡng sáng màu.', 'Riviera Cream nhấn vào đường viền vuông trên bảng màu dịu. Kem ngà và be đào là hai cách diễn giải nhẹ nhàng của cùng thiết kế.', 'Áo linen xanh nhạt hoặc trang phục trắng nhiều lớp gợi cảm giác thư thả. Một chiếc khăn nhỏ có thể nối tiếp màu gọng của Riviera Cream.', [['Kem ngà', '#D8CEB8'], ['Be đào', '#C8AC97']]],
  [17, 'Willow Moss', 440000, false, true, true, 2, 'Dáng tròn xanh rêu gợi khoảng nghỉ giữa ngày nhiều chuyển động.', 'Willow Moss kết hợp đường tròn mềm cùng sắc xanh cây lá. Tỷ lệ gọng đều để bảng màu trở thành nét nhận diện chính.', 'Áo màu đất và quần nâu nhạt đi cùng tinh thần của mẫu kính. Xanh xô thơm là lựa chọn cho một bản phối sáng hơn xanh rêu.', [['Xanh rêu dịu', '#64735B'], ['Xanh xô thơm', '#91A08B']]],
  [18, 'Halo Rose', 460000, true, false, true, 2, 'Dáng tròn hồng đất tạo một điểm màu mềm mại.', 'Halo Rose sử dụng đường viền tròn trên bảng màu hồng tiết chế. Hồng đất và hoa khô đem đến hai sắc độ cho tủ đồ hằng ngày.', 'Thử cùng áo trắng hoặc cardigan be để màu gọng hiện lên tự nhiên. Sơ mi xanh nhạt cũng là một lựa chọn hài hòa với Halo Rose.', [['Hồng đất', '#BA8F89'], ['Hoa khô', '#9C747C']]],
  [19, 'Moonstone Clear', 510000, false, false, true, 2, 'Xám sáng và xanh sương trên một phom tròn cân đối.', 'Moonstone Clear khai thác bảng màu lạnh và nhạt. Bộ ảnh minh họa màu đặc, không thể hiện độ trong hay cấu tạo thực tế của gọng.', 'Trang phục trắng hoặc xanh bạc hà nối tiếp cảm hứng trong trẻo. Đổi giữa xám ngọc và xanh sương để thử sắc độ gần nhau.', [['Xám ngọc', '#ADB5B9'], ['Xanh sương', '#A0B8B8']]],
  [20, 'Studio Cocoa', 490000, false, true, false, 2, 'Dáng tròn cacao cho những góc gặp gỡ và làm việc sáng tạo.', 'Studio Cocoa đưa sắc nâu đậm vào một đường viền tròn. Hai tông nâu dễ đặt cạnh các màu trung tính trong trang phục.', 'Sơ mi kẻ nhỏ và cardigan xám tạo tổng thể có chiều sâu. Nâu sữa là phiên bản sáng hơn cho cùng tinh thần ấm áp.', [['Cacao', '#62483D'], ['Nâu sữa', '#A38A75']]],
  [21, 'Orbit Silver', 570000, true, false, false, 2, 'Phom tròn sắc bạc cho một điểm nhấn hiện đại.', 'Orbit Silver đặt đường tròn ở trung tâm và dùng các sắc xám làm cảm hứng. Hình SVG minh họa màu sắc, không thể hiện vật liệu thực tế.', 'Sơ mi xanh và áo thun màu than là những lựa chọn phối cùng. Xám titan mang một sắc độ trầm hơn khi bạn muốn tiết chế điểm nhấn.', [['Bạc', '#ABB1B6'], ['Xám titan', '#737C83']]],
  [22, 'Horizon Bronze', 620000, false, true, true, 3, 'Dáng phi công màu đồng gợi đường chân trời rộng mở.', 'Horizon Bronze giữ phom giọt nước và cầu ngang trong bản minh họa. Màu đồng và nâu đồng tạo tổng thể ấm, rõ hình khối.', 'Áo khoác cát hoặc sơ mi denim là gợi ý để bắt đầu phối đồ. Chọn nâu đồng khi muốn điểm nhấn sâu hơn trên trang phục.', [['Đồng', '#A17D52'], ['Nâu đồng', '#806147']]],
  [23, 'Aero Smoke', 680000, true, false, true, 3, 'Tông khói lạnh trên dáng phi công có đường nét rõ ràng.', 'Aero Smoke tạo nét riêng bằng xám và xanh đậm trên phom giọt nước. Ba màu giúp thay đổi sắc độ nhưng giữ nguyên nét nhận diện.', 'Áo khoác ghi, thun trắng và denim đậm là những gợi ý phù hợp. Xanh khói thêm chút màu, còn xám chì tạo một điểm tối rõ hơn.', [['Xám khói lạnh', '#6D7880'], ['Xám chì', '#414B53'], ['Xanh khói', '#526F78']]],
  [24, 'Voyager Navy', 610000, false, true, false, 3, 'Dáng phi công navy lấy cảm hứng từ những hành trình.', 'Voyager Navy kết hợp tròng giọt nước với hai sắc xanh đậm. Cầu ngang và màu gọng tạo nhịp thị giác rõ trên trang phục sáng.', 'Phối với áo sọc hoặc sơ mi trắng cùng quần màu cát. Xanh biển mang một lựa chọn sáng hơn bên cạnh navy quen thuộc.', [['Navy', '#303F59'], ['Xanh biển', '#4B6A83']]]
];

const sizes = ['S', 'M', 'L'];
const products = definitions.map(([id, name, price, isFeatured, isBestSeller, isNew, categoryId, shortDescription, design, styling, palette]) => {
  const frameShape = ['', 'rectangle', 'round', 'aviator'][categoryId];
  const colors = palette.map(([colorName, hex], index) => ({
    id: `p${id}-c${index + 1}`, name: colorName, hex,
    images: ['front', 'angle', 'detail'].map((view) => image(`product-${id}-color-${index + 1}-${view}.svg`, svg(name, `${colorName} · ${view}`, frameShape, hex, view)))
  }));
  return {
    id, name, price, image: colors[0].images[0], categoryId, isFeatured, isBestSeller, isNew,
    shortDescription, sku: `SG-${String(id).padStart(3, '0')}`, frameShape, isDemo: true,
    colors, sizes: [...sizes],
    variants: colors.flatMap((color, ci) => sizes.map((size, si) => ({
      colorId: color.id, size,
      stock: ci === colors.length - 1 && size === 'L' ? 0 : 1 + ((id * 3 + ci * 5 + si * 2) % 15)
    }))),
    descriptionSections: [
      { title: `Thiết kế ${name}`, paragraphs: [design], image: colors[0].images[1], imageAlt: `${name}, góc nghiêng màu ${colors[0].name} — minh họa demo.` },
      { title: `Gợi ý phối cùng ${name}`, paragraphs: [styling], image: colors[1].images[2], imageAlt: `${name}, chi tiết màu ${colors[1].name} — minh họa demo.` }
    ]
  };
});

const collections = [
  [1, 'Square / Rectangle', 'square-rectangle', 'Đường nét thành thị', 'Kính vuông và chữ nhật cho trang phục hằng ngày.', 'rectangle', '#4C5963'],
  [2, 'Round', 'round', 'Nhịp tròn dịu dàng', 'Một điểm nhấn mềm cho bản phối quen thuộc.', 'round', '#B77A35'],
  [3, 'Aviator / Other', 'aviator-other', 'Cảm hứng hành trình', 'Dáng phi công và những ý tưởng phối đồ rộng mở.', 'aviator', '#A17D52']
];
const categories = collections.map(([id, name, slug, title, description, shape, hex]) => ({
  id, name, slug, description, image: image(`category-${id}.svg`, svg(title, description, shape, hex, 'front', true))
}));
const banners = collections.map(([id, , , title, subtitle, shape, hex]) => ({
  id, title, subtitle, image: image(`banner-${id}.svg`, svg(title, subtitle, shape, hex, 'front', true)),
  link: `/products?categoryId=${id}`, order: id, isActive: true
}));
const reviewRows = [
  [1, 'Minh Anh (demo)', 5, 'Mình thích dáng vuông đơn giản, dễ phối với áo sơ mi. Phần chọn màu và cỡ khá dễ hiểu.'],
  [2, 'Thu Hà (demo)', 4, 'Tông mật ong hợp với những bộ đồ màu kem. Mình muốn xem thêm gợi ý phối trang phục.'],
  [3, 'Quang Huy (demo)', 5, 'Màu vàng nhạt là kiểu mình đang tìm cho phom phi công. Tổng thể nhìn gọn và rõ nét.'],
  [4, 'Ngọc Linh (demo)', 4, 'Olive tạo điểm nhấn vừa đủ khi phối cùng áo trắng và quần be. Hai lựa chọn màu đều thú vị.'],
  [5, 'Hoàng Nam (demo)', 5, 'Dáng tròn hợp phong cách mình thường mặc. Nâu espresso là lựa chọn hay để đổi tông.'],
  [6, 'Bảo Trân (demo)', 4, 'Một mẫu đơn giản cho trang phục hằng ngày. Thông tin phiên bản được trình bày rõ.'],
  [8, 'Đức Anh (demo)', 5, 'Sắc đồng hợp với áo khoác denim. Dáng phi công tạo điểm nhấn cho bộ đồ cơ bản.'],
  [11, 'Phương Thảo (demo)', 4, 'Có ba sắc nâu để so sánh là điều mình thích. Mình chọn caramel cho trang phục sáng.'],
  [15, 'Gia Bảo (demo)', 5, 'Tông óc chó hài hòa với sơ mi ngà. Gợi ý phối đồ giúp mình hình dung rõ hơn.'],
  [18, 'Mai Chi (demo)', 4, 'Hồng đất nhẹ nhàng khi phối với cardigan be. Mình muốn khám phá thêm các màu dịu.'],
  [22, 'Tuấn Kiệt (demo)', 5, 'Mình thích sự kết hợp của dáng phi công và màu đồng. Nâu đồng cũng là lựa chọn đáng thử.'],
  [24, 'Khánh Vy (demo)', 4, 'Navy đi cùng sơ mi trắng khá hài hòa. Mình thích có thể xem riêng các góc minh họa.']
];
const reviews = reviewRows.map(([productId, author, rating, comment], index) => ({
  id: index + 1, productId, author, rating, comment,
  createdAt: `2026-11-${String(index + 1).padStart(2, '0')}T08:00:00.000Z`
}));
fs.writeFileSync(path.join(root, 'seed', 'db.seed.json'), `${JSON.stringify({ products, categories, banners, reviews, orders: [] }, null, 2)}\n`, 'utf8');
console.log(`Generated 24 products, 3 categories, 3 banners, 12 fictional reviews, empty orders and ${fs.readdirSync(assets).length} SVG placeholders. Runtime data was not changed.`);
