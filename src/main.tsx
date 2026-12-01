import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

const root = createRoot(document.getElementById('root')!)

// 개발 모드에서만: ?train-preview 로 열차 모델만 따로 확인 (배포 빌드에서는 제거됨)
if (import.meta.env.DEV && new URLSearchParams(location.search).has('train-preview')) {
  import('./dev/TrainPreview.tsx').then(({ default: TrainPreview }) => root.render(<TrainPreview />))
} else {
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}
