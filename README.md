# 3D 지하철

수도권 전철(1~9호선, 경의중앙·공항철도·경춘·수인분당·신분당·경강·서해·교외선, 우이신설·신림·김포골드·의정부·용인·인천 1/2호선)과 GTX-A, KTX·SRT 역을 three.js로 3D로 보여주는 웹앱입니다.

- **3D 노선도**: 실제 좌표 기반 노선망. 탭으로 역 선택, 노선 칩으로 한 노선만 강조
- **역 이름 검색**: 역명·부역명·영문·초성(`ㄱㄴ` → 강남) 검색
- **길찾기**: 최소 시간 / 최소 환승, 환승 도보 시간·배차 대기 포함, 예상 도착 시각. 갈림목에서는 탈 열차(행선지)와 도중에 갈라지는 열차를 안내하고, 셔틀 구간(광명·임진강 등)은 갈아타기로 안내. KTX·SRT는 예매·별도 요금이라 기본 제외(옵션으로 포함)
- **역 3D 구조**: 출구 → 계단 → 대합실 → 개찰구 → 승강장까지 걸어가는 길, 환승 경로, 하차 후 나가는 길을 3D 경로와 단계별 안내로 표시
- **도착 정보**: 갈림목을 앞둔 방향은 행선지별로 한 줄씩(예: 신도림 1호선 구로 방면 → 인천행·신창행·서동탄행·광명행). 실시간 정보가 있으면 줄마다 열차별 도착 시간·위치·행선지. 없으면 시각을 지어내지 않고 "실시간 정보 없음"과 평균 배차 간격만 표시. 3D 역 화면에서는 배차에 맞춰 열차가 들어오고 나갑니다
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

서울시 실시간 도착 API는 HTTP 전용이고 CORS를 허용하지 않아 브라우저(GitHub Pages)에서 바로 부를 수 없습니다. 그래서 `worker/`의 **Cloudflare Worker 프록시**가 API 키를 비밀값으로 보관하고, 허용한 사이트에만 HTTPS + CORS로 응답합니다(같은 역은 20초 캐시).

설정 순서 (한 번만):

1. [서울 열린데이터광장](https://data.seoul.go.kr)에서 **실시간 지하철 인증키** 발급
2. Cloudflare 계정에서 Workers 화면을 한 번 열어 `workers.dev` 하위 도메인을 만들고,
   **API 토큰**(템플릿: *Edit Cloudflare Workers*) 발급
3. GitHub 저장소 시크릿 등록: `CLOUDFLARE_API_TOKEN`, `SEOUL_API_KEY`
   (토큰이 여러 계정에 걸쳐 있을 때만 `CLOUDFLARE_ACCOUNT_ID`도 등록)
   ```bash
   # 값을 클립보드에 복사한 뒤 (값이 셸 기록에 남지 않음)
   gh secret set CLOUDFLARE_API_TOKEN -R sbi-n/seolgy --body "$(pbpaste)"
   ```
4. Actions → **Deploy realtime proxy (Cloudflare Worker)** 실행 (이후엔 `worker/` 변경 시 자동 배포)
5. 실행 요약에 나온 Worker 주소를 저장소 **Variables**의 `REALTIME_URL`로 등록
   ```bash
   gh variable set REALTIME_URL -R sbi-n/seolgy --body "https://seolgy.<하위도메인>.workers.dev"
   ```
6. 릴리스를 게시하면 실시간 정보가 켜진 상태로 Pages에 배포됩니다.

허용 사이트는 `worker/wrangler.jsonc`의 `ALLOWED_ORIGINS`에서 바꿉니다. 실시간 정보가 없는 노선·역은 "실시간 정보 없음"과 평균 배차 간격만 보여줍니다.

로컬 개발:

```bash
# A) Worker를 로컬에서 띄워 쓰기
cd worker && cp .dev.vars.example .dev.vars   # 키 입력
npx wrangler dev                                # http://localhost:8787
VITE_REALTIME_URL=http://localhost:8787 npm run dev

# B) Vite 개발 서버 프록시로 직접 (키가 빌드에 들어가므로 로컬에서만)
echo "VITE_SEOUL_API_KEY=발급받은키" > .env.local && npm run dev
```

## 데이터와 정확도

| 항목 | 출처 | 비고 |
| --- | --- | --- |
| 역 좌표, 노선별 승강장 위치·방향 | OpenStreetMap | 실측 |
| 출구 번호·위치, 휠체어 접근 출구 | OpenStreetMap `subway_entrance` | 실측 (OSM에 등록된 만큼) |
| 지하/지상/고가 구분 | OSM 선로 `tunnel`·`bridge`·`layer` | 일부 `scripts/lines.mjs`의 `STRUCTURE_OVERRIDES`로 보정 |
| 정차 순서 | `scripts/lines.mjs` (OSM 경로와 대조) | |
| 승강장 층·형식(섬식/상대식)·깊이 | [서울교통공사 역사심도 정보](https://data.seoul.go.kr/dataList/OA-13305/F/1/datasetView.do) (공공누리 1유형) | 실측, 1~8호선 277개 승강장. 그 외 노선은 추정 |
| 승강장 에스컬레이터 위치(칸-문 번호) | [서울교통공사 에스컬레이터 설치현황](https://data.seoul.go.kr/dataList/OA-22486/F/1/datasetView.do) (공공누리 1유형) | 실측, 1~8호선 82개 승강장. 위치를 칸-문 번호로 안내하고 계단 배치에 반영 |
| 환승 거리·소요시간 | [서울교통공사 환승역거리 소요시간](https://data.seoul.go.kr/dataList/OA-13290/F/1/datasetView.do) (공공누리 1유형) | 실측, 1~8호선이 포함된 환승 140건. 길찾기와 3D 환승 안내의 거리·시간에 사용 |
| 계단·대합실·개찰구 배치, 층 깊이, 통로 모양 | 일반적인 역 구조로 생성한 **모식도** | 실제와 다를 수 있음 (역사 내부 도면은 공개 데이터가 없음) |
| 배차 간격·소요 시간 | 노선별 배차 간격과 역간 거리로 추정. 지선·말단 구간(광명·서동탄·연천·임진강·지평, 2호선 지선, 5호선 강동 이후)은 별도 배차를 `scripts/lines.mjs`의 `segments`에 출처와 함께 기록 | 시간표·급행·지연 미반영. 실시간 정보가 없으면 시각 대신 간격만 표시 |

지도 데이터 © OpenStreetMap contributors (ODbL). 환승거리·역사심도 데이터 출처: 서울교통공사.

## 데이터 다시 만들기

```bash
npm run data        # OSM·서울교통공사(환승거리·역사심도·에스컬레이터) 데이터를 받아(.osm-cache) src/data/network.json 생성
npm run data:build  # 받아 둔 .osm-cache로 다시 생성만
```

노선 추가·정차역 수정·역명 변경은 `scripts/lines.mjs`에서 합니다.

## 구조

```
scripts/
  lines.mjs            노선 정의(정차 순서, 색, 배차, 속도), 보정 목록
  fetch-osm.mjs        Overpass API로 원본 받기
  fetch-seoulmetro.mjs 서울교통공사 환승거리·역사심도·에스컬레이터 받기
  xlsx.mjs             의존성 없는 최소 xlsx 읽기
  build-network.mjs    원본 -> src/data/network.json
src/
  data/network.ts      데이터 타입과 조회
  lib/topology.ts      방면/종착역, 역간 주행 시간
  lib/routing.ts       길찾기 (다익스트라, 노선별 승강장 노드)
  lib/arrivals.ts      배차 간격(구간별), 운행 시간대
  lib/realtime.ts      실시간 도착 API (선택)
  lib/stationLayout.ts 역 3D 구조 생성, 길 안내 경로
  components/NetworkMap.tsx   3D 노선도
  components/StationScene.tsx 역 3D 구조
worker/                실시간 도착정보 프록시 (Cloudflare Worker)
.github/workflows/     ci.yml(린트·빌드), deploy.yml(릴리스 -> Pages), worker.yml(Worker 배포)
```
