export const DISTRICT_MAPPING_SOURCE = 'https://xaydungchinhsach.chinhphu.vn/toan-van-nghi-quyet-so-1659-nq-ubtvqh15-sap-xep-cac-dvhc-cap-xa-cua-thanh-pho-da-nang-nam-2025-119250616202714604.htm';

const normalize = value => String(value ?? '').trim().normalize('NFC').toLocaleLowerCase('vi');
const segments = address => normalize(address).split(',').map(value => value.trim());
const EXACT_ADDRESS_EVIDENCE = new Map(Object.entries({
  '448 mẹ thứ, cẩm lệ, đà nẵng': ['Phường Hòa Xuân','https://kinhquangtruong.com/gioi-thieu/','FORMER_HOA_XUAN_EXACT_ADDRESS'],
  '146 duy tân, hải châu, đà nẵng': ['Phường Hòa Cường','https://infodoanhnghiep.com/thong-tin/Chi-Nhanh-Cong-Ty-Co-Phan-Kho-Van-Khang-Minh-Hy-Tai-Da-Nang-10549-002.html','FORMER_HOA_THUAN_TAY_EXACT_ADDRESS'],
  '12 trịnh công sơn, hải châu, đà nẵng': ['Phường Hòa Cường','https://vimda.moh.gov.vn/documents/10182/14306258/upload_00029421_1584355431076.pdf?fileId=14318487&version=1.0','FORMER_HOA_CUONG_NAM_EXACT_ADDRESS'],
  '2a hòa nam 6, hòa khánh, đà nẵng': ['Phường Hòa Khánh','https://racketgo.com/vi/court-ace-badminton-11113','CURRENT_UNIT_EXACT_ADDRESS'],
  '208 nguyễn lương bằng, liên chiểu, đà nẵng': ['Phường Liên Chiểu','https://dauthau.asia/en/businesslistings/listlocation/X-Hoa-Khanh-Bac-Ward-5010901/page-13/','FORMER_HOA_KHANH_BAC_EXACT_ADDRESS'],
  '458 nguyễn tri phương, phường hòa thuận đông, quận hải châu, đà nẵng': ['Phường Hòa Cường','https://diadiem247.com/da-nang/nha-khach-458-nguyen-tri-phuong-l31708.html','CURRENT_UNIT_EXACT_ADDRESS'],
  '07 duy tân, quận hải châu, đà nẵng': ['Phường Hòa Cường','https://static2.vietstock.vn/data/UPCOM/2024/TAI%20LIEU%20DHCD/VN/DAS_TAILIEU_DHDCD%20thuong%20nien_2024.pdf','FORMER_HOA_CUONG_BAC_EXACT_ADDRESS'],
  '44 dũng sĩ thanh khê, thanh khê, đà nẵng': ['Phường Thanh Khê','https://dsu.edu.vn/resources/post_tailieu/2ce1116d-a6da-4db1-b7f5-46492597911c.pdf','CURRENT_UNIT_EXACT_ADDRESS'],
  '45 dũng sĩ thanh khê, thanh khê, đà nẵng': ['Phường Thanh Khê','https://baodanang.vn/som-khac-phuc-tieng-on-trong-khu-dan-cu-tu-san-pickleball-3342946.html','CURRENT_UNIT_EXACT_ADDRESS'],
  '34 đỗ ngọc du, thanh khê, đà nẵng': ['Phường Thanh Khê','https://thegioithethao.vn/cau-lac-bo-cau-long-thanh-khe-dong-da-nang-f-wam7n','FORMER_THANH_KHE_DONG_EXACT_ADDRESS'],
  '50b nguyễn du, hải châu, đà nẵng': ['Phường Hải Châu','https://static2.vietstock.vn/data/OTC/2024/BCTC/VN/NAM/BDMienTrung_Baocaotaichinh_2024_Kiemtoan.pdf','FORMER_THACH_THANG_EXACT_ADDRESS'],
  '642 tôn đức thắng, hòa khánh, liên chiểu, đà nẵng': ['Phường Hòa Khánh','https://thegioithethao.vn/san-cau-long-win-win-642-ton-duc-thang-f-gMTSG','FORMER_HOA_KHANH_NAM_EXACT_ADDRESS'],
  '40 hoàng văn thái, liên chiểu, đà nẵng': ['Phường Hòa Khánh','https://vibuma.com/uploads/document/b2f2a2c68dbf80573ebf5ca1b613668f.pdf','FORMER_HOA_MINH_EXACT_ADDRESS'],
  '132 tô hiến thành, sơn trà, đà nẵng': ['Phường An Hải','https://www.decathlon.vn/blog/san-pickleball-son-tra/','FORMER_PHUOC_MY_EXACT_ADDRESS'],
  '01a phan đăng lưu, hòa cường, đà nẵng': ['Phường Hòa Cường','https://caulongdanang.wordpress.com/page/6/','CURRENT_UNIT_EXACT_ADDRESS'],
  '35 trần quang diệu, sơn trà, đà nẵng': ['Phường An Hải','https://tinbds.com/da-nang/son-tra/duong-tran-quang-dieu','FORMER_AN_HAI_TAY_EXACT_ADDRESS'],
  '04 lê duẩn, hải châu, đà nẵng': ['Phường Hải Châu','https://thoibaotaichinhvietnam.vn/mb-thong-bao-thay-doi-ten-va-dia-diem-phong-giao-dich-le-duan-chi-nhan-da-nang-132309.html','FORMER_HAI_CHAU_1_EXACT_ADDRESS'],
}));
const LEGACY_TO_CURRENT = new Map(Object.entries({
  'thanh bình':'Phường Hải Châu',
  'bình thuận':'Phường Hòa Cường','hòa thuận tây':'Phường Hòa Cường','hòa cường bắc':'Phường Hòa Cường','hòa cường nam':'Phường Hòa Cường',
  'xuân hà':'Phường Thanh Khê','chính gián':'Phường Thanh Khê','thạc gián':'Phường Thanh Khê','thanh khê tây':'Phường Thanh Khê','thanh khê đông':'Phường Thanh Khê',
  'hòa an':'Phường An Khê','hòa phát':'Phường An Khê','an khê':'Phường An Khê',
  'phước mỹ':'Phường An Hải','an hải bắc':'Phường An Hải','an hải nam':'Phường An Hải',
  'thọ quang':'Phường Sơn Trà','nại hiên đông':'Phường Sơn Trà','mân thái':'Phường Sơn Trà',
  'mỹ an':'Phường Ngũ Hành Sơn','khuê mỹ':'Phường Ngũ Hành Sơn','hòa hải':'Phường Ngũ Hành Sơn','hòa quý':'Phường Ngũ Hành Sơn',
  'hòa khánh nam':'Phường Hòa Khánh','hòa minh':'Phường Hòa Khánh','hòa sơn':'Phường Hòa Khánh',
  'hòa khánh bắc':'Phường Liên Chiểu',
  'hòa thọ tây':'Phường Cẩm Lệ','hòa thọ đông':'Phường Cẩm Lệ','khuê trung':'Phường Cẩm Lệ',
  'hòa xuân':'Phường Hòa Xuân','hòa châu':'Phường Hòa Xuân','hòa phước':'Phường Hòa Xuân',
  'hòa khương':'Xã Hòa Tiến','hòa tiến':'Xã Hòa Tiến',
}));
const CURRENT_EXPLICIT = new Map([
  ['phường hải châu','Phường Hải Châu'],['phường hòa cường','Phường Hòa Cường'],['phường thanh khê','Phường Thanh Khê'],
  ['phường an khê','Phường An Khê'],['phường an hải','Phường An Hải'],['phường sơn trà','Phường Sơn Trà'],
  ['phường ngũ hành sơn','Phường Ngũ Hành Sơn'],['phường hòa khánh','Phường Hòa Khánh'],['phường liên chiểu','Phường Liên Chiểu'],
  ['phường cẩm lệ','Phường Cẩm Lệ'],['phường hòa xuân','Phường Hòa Xuân'],['xã hòa tiến','Xã Hòa Tiến'],
]);
const stripPrefix = value => value.replace(/^(?:phường|xã)\s+/u, '');

export function mapDaNangDistrict(address) {
  const exact = EXACT_ADDRESS_EVIDENCE.get(normalize(address));
  if (exact) return { status:'VERIFIED_ONLINE_ADMIN_MAPPING', district:exact[0], matched_address_part:normalize(address), basis:exact[2], source:exact[1], registry_source:DISTRICT_MAPPING_SOURCE };
  for (const part of segments(address)) {
    if (CURRENT_EXPLICIT.has(part)) return { status:'VERIFIED_ONLINE_ADMIN_MAPPING', district:CURRENT_EXPLICIT.get(part), matched_address_part:part, basis:'CURRENT_UNIT_EXPLICIT_IN_ADDRESS', source:DISTRICT_MAPPING_SOURCE };
    const legacy = stripPrefix(part);
    if (LEGACY_TO_CURRENT.has(legacy)) return { status:'VERIFIED_ONLINE_ADMIN_MAPPING', district:LEGACY_TO_CURRENT.get(legacy), matched_address_part:part, basis:'LEGACY_UNIT_EXPLICIT_IN_ADDRESS_AND_RESOLUTION_1659', source:DISTRICT_MAPPING_SOURCE };
    for (const [oldUnit, district] of LEGACY_TO_CURRENT) if (part.endsWith(`xã ${oldUnit}`) || part.endsWith(`phường ${oldUnit}`)) return { status:'VERIFIED_ONLINE_ADMIN_MAPPING', district, matched_address_part:part, basis:'LEGACY_UNIT_EXPLICIT_IN_ADDRESS_AND_RESOLUTION_1659', source:DISTRICT_MAPPING_SOURCE };
  }
  return { status:'UNRESOLVED', district:null, matched_address_part:null, basis:'ADDRESS_HAS_NO_UNAMBIGUOUS_COMMUNE_LEVEL_UNIT', source:DISTRICT_MAPPING_SOURCE };
}
