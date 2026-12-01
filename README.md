# 3D 지하철

수도권 전철(1~9호선, 경의중앙·공항철도·경춘·수인분당·신분당·경강·서해·교외선, 우이신설·신림·김포골드·의정부·용인·인천 1/2호선)과 GTX-A, KTX·SRT 역을 three.js로 3D로 보여주는 웹앱입니다.

- **3D 노선도**: 실제 좌표 기반 노선망. 탭으로 역 선택, 노선 칩으로 한 노선만 강조
- **역 이름 검색**: 역명·부역명·영문·초성(`ㄱㄴ` → 강남) 검색
- **길찾기**: 최소 시간 / 최소 환승, 환승 도보 시간·배차 대기 포함, 도착 예정 시각
- **역 3D 구조**: 출구 → 계단 → 대합실 → 개찰구 → 승강장까지 걸어가는 길, 환승 경로, 하차 후 나가는 길을 3D 경로와 단계별 안내로 표시
- **예상 도착 시간**: 방향별 다음 열차 2대와 위치(몇 번째 전역). 3D 역 화면에서는 도착 시간에 맞춰 열차가 들어오고 나갑니다
- 모바일 우선 레이아웃(하단 시트), 데스크톱에서는 측면 패널

## 실행

```bash
npm install
npm run dev
```

개발 서버에서 주소 뒤에 `?trains`를 붙이면(예: `http://localhost:5173/?trains`) 3D 역 화면의 모든 열차를 정차 상태로 띄워 모양을 확인할 수 있습니다. (개발 모드 전용)

## 배포 (GitHub Pages)

- `main` 브랜치에 push하거나 PR을 열면 **CI**(`.github/workflows/ci.yml`)가 린트와 빌드를 확인합니다.
- GitHub에서 **릴리스를 게시(Publish release)** 하면 **Deploy**(`.github/workflows/deploy.yml`)가 그 태그로 빌드해 GitHub Pages에 배포하고, 빌드 결과 zip을 릴리스에 첨부합니다.
- Actions 탭에서 Deploy 워크플로를 수동 실행할 수도 있습니다.
- 배포 주소: https://sbi-n.github.io/seolgy/ (빌드 시 `BASE_PATH=/<저장소명>/` 로 하위 경로를 맞춤)

```bash
# 릴리스 만들기 예시 (gh CLI)
gh release create v0.1.0 --generate-notes
```

## 실시간 도착 정보 (선택)

[서울 열린데이터광장](https://data.seoul.go.kr)에서 *실시간 지하철 도착정보* 키를 받아 `.env.local`에 넣으면 실시간 정보를 우선 표시합니다.

```
VITE_SEOUL_API_KEY=발급받은키
```

이 API는 CORS를 허용하지 않아 `vite.config.ts`의 dev/preview 서버 프록시(`/seoul-api`)로 호출합니다. 정적 호스팅에 배포할 때는 같은 경로의 프록시를 따로 두어야 합니다. 키가 없거나 실시간 정보가 없는 노선은 추정치를 보여줍니다.

## 데이터와 정확도

| 항목 | 출처 | 비고 |
| --- | --- | --- |
| 역 좌표, 노선별 승강장 위치·방향 | OpenStreetMap | 실측 |
| 출구 번호·위치, 휠체어 접근 출구 | OpenStreetMap `subway_entrance` | 실측 (OSM에 등록된 만큼) |
| 지하/지상/고가 구분 | OSM 선로 `tunnel`·`bridge`·`layer` | 일부 `scripts/lines.mjs`의 `STRUCTURE_OVERRIDES`로 보정 |
| 정차 순서 | `scripts/lines.mjs` (OSM 경로와 대조) | |
| 계단·대합실·개찰구 배치, 층 깊이 | 일반적인 역 구조로 생성한 **모식도** | 실제와 다를 수 있음 |
| 도착 시간·소요 시간 | 노선별 배차 간격과 역간 거리로 추정 | 시간표·급행·지연 미반영 |

지도 데이터 © OpenStreetMap contributors (ODbL).

## 데이터 다시 만들기

```bash
npm run data        # OSM에서 받아(.osm-cache) src/data/network.json 생성
npm run data:build  # 받아 둔 .osm-cache로 다시 생성만
```

노선 추가·정차역 수정·역명 변경은 `scripts/lines.mjs`에서 합니다.

## 구조

```
scripts/
  lines.mjs            노선 정의(정차 순서, 색, 배차, 속도), 보정 목록
  fetch-osm.mjs        Overpass API로 원본 받기
  build-network.mjs    원본 -> src/data/network.json
src/
  data/network.ts      데이터 타입과 조회
  lib/topology.ts      방면/종착역, 역간 주행 시간
  lib/routing.ts       길찾기 (다익스트라, 노선별 승강장 노드)
  lib/arrivals.ts      예상 도착 시간
  lib/realtime.ts      실시간 도착 API (선택)
  lib/stationLayout.ts 역 3D 구조 생성, 길 안내 경로
  components/NetworkMap.tsx   3D 노선도
  components/StationScene.tsx 역 3D 구조
```
