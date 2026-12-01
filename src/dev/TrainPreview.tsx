// 개발 전용: 열차 모델 확인 화면 (http://localhost:5173/?train-preview[=노선id])
import { OrbitControls } from '@react-three/drei'
import { Canvas } from '@react-three/fiber'
import { DeformeTrain } from '../components/Train3D'
import { getLine } from '../data/network'

// ?train-preview=노선id&view=front|side
export default function TrainPreview() {
  const q = new URLSearchParams(location.search)
  const line = getLine(q.get('train-preview') || '2')
  const front = q.get('view') === 'front'
  const cam: [number, number, number] = front ? [37, 3.2, 9] : [-6, 2.2, 9]
  const target: [number, number, number] = front ? [26.5, 1.9, 0] : [-12, 1.2, 0]
  return (
    <div style={{ position: 'fixed', inset: 0 }}>
      <Canvas camera={{ position: cam, fov: 40 }} onCreated={({ gl }) => gl.setClearColor('#ffffff')}>
        <ambientLight intensity={2.1} />
        <directionalLight position={[60, 120, 80]} intensity={1.3} />
        <OrbitControls target={target} />
        {/* 선로 */}
        <mesh position={[0, -0.25, 0]}>
          <boxGeometry args={[80, 0.3, 3.8]} />
          <meshLambertMaterial color="#f4f4f4" />
        </mesh>
        {[-0.75, 0.75].map((z) => (
          <mesh key={z} position={[0, -0.09, z]}>
            <boxGeometry args={[80, 0.18, 0.16]} />
            <meshLambertMaterial color="#9b9b9b" />
          </mesh>
        ))}
        <DeformeTrain line={line} platformLength={60} />
      </Canvas>
    </div>
  )
}
