// 노선 정의: 정차 순서(역 이름 배열)는 OSM 경로 관계를 기준으로 정리했다.
// headway: [출퇴근 시간, 평시] 배차 간격(분, 추정치), speed: 역간 주행 속도(km/h, 실제 소요시간에 맞춘 근사치)
// side: 열차 통행 방향 (left = 좌측통행, 코레일 계열)
// structure: OSM 선로 정보가 없을 때 쓰는 기본 구조, depth: 지하 깊이 순위(작을수록 얕음)
// segments: 운행 계통 보정. 지선·말단 구간은 본선보다 열차가 드물거나 정해진 역까지만 오간다.
//   stations: 구간에 속한 역(이 역들끼리 잇는 선로가 대상), headway: 그 구간 배차 [출퇴근, 평시](분)
//   rare: 하루 몇 회뿐인 구간의 안내 문구 (배차 간격 대신 표시)
//   runsTo: 이 구간 열차가 반대쪽에서 오가는 끝 역. 그 너머로는 직통하지 않는다 (길찾기에서 갈아타기)
//   main: 노선 끝이 이 구간 안에 있을 때, 구간 밖에서 방향을 표시할 주요 종착역
//   speed: 이 구간 주행 속도(km/h)
//   값의 출처는 각 항목 주석 (나무위키·코레일 보도 등, 시간표가 바뀌면 함께 고친다)

const s = (str) => str.trim().split(/\s+/)

export const LINES = [
  {
    id: '1', name: '1호선', short: '1', color: '#0052A4', kind: 'metro',
    headway: [5, 10], speed: 52, side: 'left', structure: 'ground', depth: 1, cars: 10,
    paths: [
      s('연천 전곡 청산 소요산 동두천 보산 동두천중앙 지행 덕정 덕계 양주 녹양 가능 의정부 회룡 망월사 도봉산 도봉 방학 창동 녹천 월계 광운대 석계 신이문 외대앞 회기 청량리 제기동 신설동 동묘앞 동대문 종로5가 종로3가 종각 시청 서울역 남영 용산 노량진 대방 신길 영등포 신도림 구로 구일 개봉 오류동 온수 역곡 소사 부천 중동 송내 부개 부평 백운 동암 간석 주안 도화 제물포 도원 동인천 인천'),
      s('구로 가산디지털단지 독산 금천구청 석수 관악 안양 명학 금정 군포 당정 의왕 성균관대 화서 수원 세류 병점 세마 오산대 오산 진위 송탄 서정리 평택지제 평택 성환 직산 두정 천안 봉명 쌍용 아산 탕정 배방 온양온천 신창'),
      s('병점 서동탄'),
      s('금천구청 광명'),
    ],
    segments: [
      // 광명셔틀: 영등포~광명만 오가며 보통 한 시간에 1대 (나무위키 '수도권 전철 1호선/광명셔틀')
      { stations: s('금천구청 광명'), headway: [60, 60], runsTo: '영등포' },
      // 서동탄행은 서동탄~광운대 계통, 12~30분 간격 (나무위키 '서동탄역', '수도권 전철 1호선/운행 계통')
      { stations: s('병점 서동탄'), headway: [15, 25], runsTo: '광운대' },
      // 신창행 20~40분 (나무위키 '수도권 전철 1호선/운행 계통')
      { stations: s('천안 봉명 쌍용 아산 탕정 배방 온양온천 신창'), headway: [20, 40] },
      // 소요산~연천: 1시간, 출퇴근 40분 (코레일 2023.12 연장 운행 보도)
      { stations: s('소요산 청산 전곡 연천'), headway: [40, 60], main: '소요산' },
    ],
  },
  {
    id: '2', name: '2호선', short: '2', color: '#00A84D', kind: 'metro',
    headway: [2.5, 5], speed: 47, side: 'right', structure: 'underground', depth: 2, cars: 10,
    loop: true,
    paths: [
      s('시청 을지로입구 을지로3가 을지로4가 동대문역사문화공원 신당 상왕십리 왕십리 한양대 뚝섬 성수 건대입구 구의 강변 잠실나루 잠실 잠실새내 종합운동장 삼성 선릉 역삼 강남 교대 서초 방배 사당 낙성대 서울대입구 봉천 신림 신대방 구로디지털단지 대림 신도림 문래 영등포구청 당산 합정 홍대입구 신촌 이대 아현 충정로 시청'),
      s('성수 용답 신답 용두 신설동'),
      s('신도림 도림천 양천구청 신정네거리 까치산'),
    ],
    segments: [
      // 성수지선: 출퇴근 7~11분, 평시 9~16분 (나무위키 '성수지선')
      { stations: s('성수 용답 신답 용두 신설동'), headway: [9, 12] },
      // 신정지선: 약 10분 (나무위키 '신정지선')
      { stations: s('신도림 도림천 양천구청 신정네거리 까치산'), headway: [10, 10] },
    ],
  },
  {
    id: '3', name: '3호선', short: '3', color: '#EF7C1C', kind: 'metro',
    headway: [4, 7], speed: 45, side: 'right', structure: 'underground', depth: 3, cars: 10,
    paths: [
      s('대화 주엽 정발산 마두 백석 대곡 화정 원당 원흥 삼송 지축 구파발 연신내 불광 녹번 홍제 무악재 독립문 경복궁 안국 종로3가 을지로3가 충무로 동대입구 약수 금호 옥수 압구정 신사 잠원 고속터미널 교대 남부터미널 양재 매봉 도곡 대치 학여울 대청 일원 수서 가락시장 경찰병원 오금'),
    ],
  },
  {
    id: '4', name: '4호선', short: '4', color: '#00A5DE', kind: 'metro',
    headway: [4, 7], speed: 46, side: 'right', structure: 'underground', depth: 3, cars: 10,
    paths: [
      s('진접 오남 별내별가람 불암산 상계 노원 창동 쌍문 수유 미아 미아사거리 길음 성신여대입구 한성대입구 혜화 동대문 동대문역사문화공원 충무로 명동 회현 서울역 숙대입구 삼각지 신용산 이촌 동작 총신대입구 사당 남태령 선바위 경마공원 대공원 과천 정부과천청사 인덕원 평촌 범계 금정 산본 수리산 대야미 반월 상록수 한대앞 중앙 고잔 초지 안산 신길온천 정왕 오이도'),
    ],
  },
  {
    id: '5', name: '5호선', short: '5', color: '#996CAC', kind: 'metro',
    headway: [4, 6], speed: 44, side: 'right', structure: 'underground', depth: 4, cars: 8,
    paths: [
      s('방화 개화산 김포공항 송정 마곡 발산 우장산 화곡 까치산 신정 목동 오목교 양평 영등포구청 영등포시장 신길 여의도 여의나루 마포 공덕 애오개 충정로 서대문 광화문 종로3가 을지로4가 동대문역사문화공원 청구 신금호 행당 왕십리 마장 답십리 장한평 군자 아차산 광나루 천호 강동 길동 굽은다리 명일 고덕 상일동 강일 미사 하남풍산 하남시청 하남검단산'),
      s('강동 둔촌동 올림픽공원 방이 오금 개롱 거여 마천'),
    ],
    segments: [
      // 강동에서 갈라진 뒤 하남·마천 쪽 모두 열차가 절반 (나무위키 '마천지선')
      { stations: s('강동 둔촌동 올림픽공원 방이 오금 개롱 거여 마천'), headway: [8, 12] },
      { stations: s('강동 길동 굽은다리 명일 고덕 상일동 강일 미사 하남풍산 하남시청 하남검단산'), headway: [8, 12] },
    ],
  },
  {
    id: '6', name: '6호선', short: '6', color: '#CD7C2F', kind: 'metro',
    headway: [5, 8], speed: 42, side: 'right', structure: 'underground', depth: 5, cars: 8,
    paths: [
      s('응암 새절 증산 디지털미디어시티 월드컵경기장 마포구청 망원 합정 상수 광흥창 대흥 공덕 효창공원앞 삼각지 녹사평 이태원 한강진 버티고개 약수 청구 신당 동묘앞 창신 보문 안암 고려대 월곡 상월곡 돌곶이 석계 태릉입구 화랑대 봉화산 신내'),
    ],
    // 응암순환: 응암 → 역촌 → 불광 → 독바위 → 연신내 → 구산 → 응암 (단방향)
    oneWayPaths: [s('응암 역촌 불광 독바위 연신내 구산 응암')],
  },
  {
    id: '7', name: '7호선', short: '7', color: '#747F00', kind: 'metro',
    headway: [3.5, 6], speed: 45, side: 'right', structure: 'underground', depth: 5, cars: 8,
    paths: [
      s('장암 도봉산 수락산 마들 노원 중계 하계 공릉 태릉입구 먹골 중화 상봉 면목 사가정 용마산 중곡 군자 어린이대공원 건대입구 자양 청담 강남구청 학동 논현 반포 고속터미널 내방 이수 남성 숭실대입구 상도 장승배기 신대방삼거리 보라매 신풍 대림 남구로 가산디지털단지 철산 광명사거리 천왕 온수 까치울 부천종합운동장 춘의 신중동 부천시청 상동 삼산체육관 굴포천 부평구청 산곡 석남'),
    ],
  },
  {
    id: '8', name: '8호선', short: '8', color: '#E6186C', kind: 'metro',
    headway: [5, 7], speed: 42, side: 'right', structure: 'underground', depth: 5, cars: 6,
    paths: [
      s('별내 다산 동구릉 구리 장자호수공원 암사역사공원 암사 천호 강동구청 몽촌토성 잠실 석촌 송파 가락시장 문정 장지 복정 남위례 산성 남한산성입구 단대오거리 신흥 수진 모란'),
    ],
  },
  {
    id: '9', name: '9호선', short: '9', color: '#BDB092', kind: 'metro',
    headway: [4, 6], speed: 44, side: 'right', structure: 'underground', depth: 6, cars: 6,
    paths: [
      s('개화 김포공항 공항시장 신방화 마곡나루 양천향교 가양 증미 등촌 염창 신목동 선유도 당산 국회의사당 여의도 샛강 노량진 노들 흑석 동작 구반포 신반포 고속터미널 사평 신논현 언주 선정릉 삼성중앙 봉은사 종합운동장 삼전 석촌고분 석촌 송파나루 한성백제 올림픽공원 둔촌오륜 중앙보훈병원'),
    ],
  },
  {
    id: 'K', name: '경의중앙선', short: '경의중앙', color: '#77C4A3', kind: 'commuter',
    headway: [10, 15], speed: 58, side: 'left', structure: 'ground', depth: 6, cars: 8,
    paths: [
      s('지평 용문 원덕 양평 오빈 아신 국수 신원 양수 운길산 팔당 도심 덕소 양정 도농 구리 양원 망우 상봉 중랑 회기 청량리 왕십리 응봉 옥수 한남 서빙고 이촌 용산 효창공원앞 공덕 서강대 홍대입구 가좌 디지털미디어시티 수색 한국항공대 강매 행신 능곡 대곡 곡산 백마 풍산 일산 탄현 야당 운정 금릉 금촌 월롱 파주 문산 운천 임진강'),
      s('서울역 신촌 가좌'),
    ],
    segments: [
      // 문산~임진강 셔틀: 평일 하루 2회, 주말 4회 (나무위키 '수도권 전철 경의·중앙선')
      { stations: s('문산 운천 임진강'), headway: [240, 240], rare: '평일 하루 2회·주말 4회', runsTo: '문산', main: '문산' },
      // 용문~지평: 하루 6~7회 (나무위키 '지평역')
      { stations: s('용문 지평'), headway: [150, 150], rare: '하루 6~7회', main: '용문' },
    ],
  },
  {
    id: 'A', name: '공항철도', short: '공항', color: '#0090D2', kind: 'commuter',
    headway: [8, 12], speed: 64, side: 'right', structure: 'underground', depth: 7, cars: 6,
    paths: [
      s('서울역 공덕 홍대입구 디지털미디어시티 마곡나루 김포공항 계양 검암 청라국제도시 영종 운서 공항화물청사 인천공항1터미널 인천공항2터미널'),
    ],
  },
  {
    id: 'G', name: '경춘선', short: '경춘', color: '#0C8E72', kind: 'commuter',
    headway: [12, 20], speed: 68, side: 'left', structure: 'ground', depth: 4, cars: 8,
    paths: [
      s('청량리 회기 중랑 상봉 망우 신내 갈매 별내 퇴계원 사릉 금곡 평내호평 천마산 마석 대성리 청평 상천 가평 굴봉산 백양리 강촌 김유정 남춘천 춘천'),
      s('광운대 상봉'),
    ],
  },
  {
    id: 'SB', name: '수인분당선', short: '수인분당', color: '#FABE00', kind: 'commuter',
    headway: [5, 10], speed: 50, side: 'left', structure: 'underground', depth: 5, cars: 6,
    paths: [
      s('청량리 왕십리 서울숲 압구정로데오 강남구청 선정릉 선릉 한티 도곡 구룡 개포동 대모산입구 수서 복정 가천대 태평 모란 야탑 이매 서현 수내 정자 미금 오리 죽전 보정 구성 신갈 기흥 상갈 청명 영통 망포 매탄권선 수원시청 매교 수원 고색 오목천 어천 야목 사리 한대앞 중앙 고잔 초지 안산 신길온천 정왕 오이도 달월 월곶 소래포구 인천논현 호구포 남동인더스파크 원인재 연수 송도 인하대 숭의 신포 인천'),
    ],
  },
  {
    id: 'S', name: '신분당선', short: '신분당', color: '#D4003B', kind: 'metro',
    headway: [4, 6], speed: 68, side: 'right', structure: 'underground', depth: 8, cars: 6,
    paths: [s('신사 논현 신논현 강남 양재 양재시민의숲 청계산입구 판교 정자 미금 동천 수지구청 성복 상현 광교중앙 광교')],
  },
  {
    id: 'KK', name: '경강선', short: '경강', color: '#0054A6', kind: 'commuter',
    headway: [10, 15], speed: 72, side: 'left', structure: 'ground', depth: 7, cars: 4,
    paths: [s('판교 성남 이매 삼동 경기광주 초월 곤지암 신둔도예촌 이천 부발 세종대왕릉 여주')],
  },
  {
    id: 'WS', name: '서해선', short: '서해', color: '#8FC31F', kind: 'commuter',
    headway: [12, 15], speed: 62, side: 'left', structure: 'ground', depth: 7, cars: 4,
    paths: [s('일산 풍산 백마 곡산 대곡 능곡 김포공항 원종 부천종합운동장 소사 소새울 시흥대야 신천 신현 시흥시청 시흥능곡 달미 선부 초지 시우 원시')],
  },
  {
    id: 'GW', name: '교외선', short: '교외', color: '#E06040', kind: 'commuter',
    headway: [90, 120], speed: 55, side: 'left', structure: 'ground', depth: 1, cars: 4,
    paths: [s('대곡 원릉 일영 장흥 송추 의정부')],
  },
  {
    id: 'UI', name: '우이신설선', short: '우이', color: '#B0CE18', kind: 'light',
    headway: [4, 6], speed: 36, side: 'right', structure: 'underground', depth: 7, cars: 2,
    paths: [s('북한산우이 솔밭공원 4.19민주묘지 가오리 화계 삼양 삼양사거리 솔샘 북한산보국문 정릉 성신여대입구 보문 신설동')],
  },
  {
    id: 'SL', name: '신림선', short: '신림', color: '#6789CA', kind: 'light',
    headway: [4, 6], speed: 36, side: 'right', structure: 'underground', depth: 8, cars: 3,
    paths: [s('샛강 대방 서울지방병무청 보라매 보라매공원 보라매병원 당곡 신림 서원 서울대벤처타운 관악산')],
  },
  {
    id: 'GF', name: '김포골드라인', short: '김포', color: '#A17800', kind: 'light',
    headway: [3, 6], speed: 38, side: 'right', structure: 'underground', depth: 7, cars: 2,
    paths: [s('양촌 구래 마산 장기 운양 걸포북변 사우 풍무 고촌 김포공항')],
  },
  {
    id: 'U', name: '의정부경전철', short: '의정부', color: '#FDA600', kind: 'light',
    headway: [4, 8], speed: 36, side: 'right', structure: 'elevated', depth: 1, cars: 2,
    paths: [s('발곡 회룡 범골 경전철의정부 의정부시청 흥선 의정부중앙 동오 새말 경기도청북부청사 효자 곤제 어룡 송산 탑석')],
  },
  {
    id: 'EV', name: '용인에버라인', short: '용인', color: '#509F22', kind: 'light',
    headway: [4, 8], speed: 36, side: 'right', structure: 'elevated', depth: 1, cars: 1,
    paths: [s('기흥 강남대 지석 어정 동백 초당 삼가 시청·용인대 명지대 김량장 용인중앙시장 고진 보평 둔전 전대·에버랜드')],
  },
  {
    id: 'I1', name: '인천 1호선', short: '인천1', color: '#7CA8D5', kind: 'metro',
    headway: [4, 8], speed: 40, side: 'right', structure: 'underground', depth: 3, cars: 8,
    paths: [s('검단호수공원 신검단중앙 아라 계양 귤현 박촌 임학 계산 경인교대입구 작전 갈산 부평구청 부평시장 부평 동수 부평삼거리 간석오거리 인천시청 예술회관 인천터미널 문학경기장 선학 신연수 원인재 동춘 동막 캠퍼스타운 테크노파크 지식정보단지 인천대입구 센트럴파크 국제업무지구 송도달빛축제공원')],
  },
  {
    id: 'I2', name: '인천 2호선', short: '인천2', color: '#ED8B00', kind: 'light',
    headway: [4, 7], speed: 38, side: 'right', structure: 'underground', depth: 5, cars: 2,
    paths: [s('검단오류 왕길 검단사거리 마전 완정 독정 검암 검바위 아시아드경기장 서해구청 가정 가정중앙시장 석남 서부여성회관 인천가좌 가재울 주안국가산단 주안 시민공원 석바위시장 인천시청 석천사거리 모래내시장 만수 남동구청 인천대공원 운연')],
  },
  {
    id: 'GTXA', name: 'GTX-A', short: 'GTX-A', color: '#9A6292', kind: 'express',
    headway: [10, 17], speed: 130, side: 'right', structure: 'underground', depth: 10, cars: 8,
    dwell: 1,
    paths: [s('운정중앙 킨텍스 대곡 연신내 서울역'), s('수서 성남 구성 동탄')],
  },
  {
    id: 'KTX', name: 'KTX', short: 'KTX', color: '#1F2F5C', kind: 'highspeed',
    headway: [20, 40], speed: 215, side: 'left', structure: 'ground', depth: 2, cars: 20,
    dwell: 2,
    paths: [
      s('서울역 광명 천안아산 오송 대전 김천구미 동대구 경주 울산 부산'),
      s('용산 광명'),
      s('오송 공주 익산 정읍 광주송정 나주 목포'),
      s('익산 전주 남원 곡성 구례구 순천 여천 여수엑스포'),
      s('서울역 청량리 상봉 양평 만종 횡성 둔내 평창 진부 강릉'),
    ],
    segments: [
      // 강릉선은 일반선 구간이 섞여 서울역~강릉이 2시간 안팎 (경부고속선 속도로 계산하면 76분으로 너무 짧음)
      { stations: s('서울역 청량리 상봉 양평 만종 횡성 둔내 평창 진부 강릉'), speed: 125 },
    ],
  },
  {
    id: 'SRT', name: 'SRT', short: 'SRT', color: '#6D2B5E', kind: 'highspeed',
    headway: [20, 40], speed: 215, side: 'left', structure: 'ground', depth: 9, cars: 10,
    dwell: 2,
    paths: [
      s('수서 동탄 평택지제 천안아산 오송 대전 김천구미 동대구 경주 울산 부산'),
      s('오송 공주 익산 정읍 광주송정 나주 목포'),
    ],
  },
]

// 이름이 다르지만 같은 역(환승역)으로 묶어야 하는 경우: 표시명 -> 같은 역으로 볼 다른 이름
export const SAME_STATION = {
  총신대입구: ['이수'],
}

// 이름은 같지만 환승역이 아닌 경우: 역 이름 -> 따로 떼어낼 노선
export const SEPARATE_STATIONS = {
  신촌: ['K'],
}

// 이름이 다른 인접 역 간 도보 연결 (분)
export const WALK_LINKS = [
  ['천안아산', '아산', 4],
  ['경전철의정부', '의정부', 6],
]

// OSM 이름 표기와 다른 경우의 별칭 (표시명 -> OSM 이름 후보)
export const NAME_ALIASES = {
  김천구미: ['김천(구미)', '김천구미'],
  서울역: ['서울역', '서울'],
  '시청·용인대': ['시청·용인대'],
  '전대·에버랜드': ['전대·에버랜드'],
  '4.19민주묘지': ['4.19민주묘지', '4·19민주묘지'],
  // 2026.7 인천 서구 -> 서해구 개편에 따른 역명 변경
  서해구청: ['서해구청', '서구청'],
}

// OSM에서 찾지 못할 때 쓰는 좌표 (lat, lng)
export const FALLBACK_COORDS = {
  경주: [35.7983, 129.1394],
  성남: [37.3947, 127.1213],
}

// OSM 선로 태그가 실제와 다른 구간 보정: '노선|역' -> 구조
export const STRUCTURE_OVERRIDES = {
  '1|안양': 'ground', '1|명학': 'ground', '1|금정': 'ground', '1|군포': 'ground',
  '1|당정': 'ground', '1|의왕': 'ground', '1|성균관대': 'ground',
  'KTX|동대구': 'ground', 'KTX|서울역': 'ground', 'KTX|용산': 'ground',
}

// 서울교통공사 역사심도 데이터의 옛 역명·줄임말 -> 현재 역명 ('호선|이름')
export const DEPTH_NAME_FIX = {
  '2|을지3가': '을지로3가',
  '2|을지4가': '을지로4가',
  '2|구로디지털': '구로디지털단지',
  '4|당고개': '불암산',
  '4|미아삼거리': '미아사거리',
  '5|애오게': '애오개',
  '5|동대문운동장': '동대문역사문화공원',
  '5|둔촌': '둔촌동',
  '6|DMC': '디지털미디어시티',
  '7|뚝섬유원지': '자양',
  '7|숭실대': '숭실대입구',
  '7|신대방': '신대방삼거리',
  '7|광명': '광명사거리',
}

// 원본 표기에서 부역명(괄호 안)을 분리한 정식 명칭 보조 정보
export const SUB_NAMES = {
  총신대입구: '이수',
  쌍용: '나사렛대',
  신창: '순천향대',
  왕십리: '성동구청',
  구의: '광진구청',
  강변: '동서울터미널',
  잠실: '송파구청',
  삼성: '무역센터',
  교대: '법원·검찰청',
  방배: '백석예술대',
  서울대입구: '관악구청',
  대림: '구로구청',
  아현: '추계예술대',
  충정로: '경기대입구',
  남부터미널: '예술의전당',
  수유: '강북구청',
  한성대입구: '삼선교',
  혜화: '서울대학교병원',
  회현: '남대문시장',
  대공원: '서울랜드',
  초지: '신안산대학교',
  이촌: '국립중앙박물관',
  진부: '오대산',
}
