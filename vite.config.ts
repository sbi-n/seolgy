import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// 서울시 실시간 도착정보 API(swopenapi)는 CORS 헤더가 없어 개발/프리뷰 서버에서 프록시한다.
const seoulApiProxy = {
  '/seoul-api': {
    target: 'http://swopenapi.seoul.go.kr',
    changeOrigin: true,
    rewrite: (p: string) => p.replace(/^\/seoul-api/, '/api/subway'),
  },
}

// GitHub Pages(프로젝트 페이지)는 /<저장소명>/ 아래에서 서비스되므로 배포 빌드에서 BASE_PATH로 지정한다
const base = process.env.BASE_PATH ?? '/'

// https://vite.dev/config/
export default defineConfig({
  base,
  devtools: {
    // Remove this `apply` property to enable devtools for build as well
    apply: 'serve',
  },
  plugins: [react()],
  server: { host: true, proxy: seoulApiProxy },
  preview: { host: true, proxy: seoulApiProxy },
  build: {
    chunkSizeWarningLimit: 1400,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [{ name: 'three', test: /node_modules[\\/](three|@react-three)/ }],
        },
      },
    },
  },
})
