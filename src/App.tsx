// 0단계 자리표시 화면. 4단계에서 테이블 UI로 교체한다.
export default function App() {
  return (
    <main style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', background: '#0b3d2e', color: '#f2efe6', fontFamily: 'system-ui, sans-serif' }}>
      <div style={{ textAlign: 'center' }}>
        <h1 style={{ margin: 0 }}>Hold'em Lab</h1>
        <p style={{ opacity: 0.7 }}>0단계: 프로젝트 골격. 설계는 docs/architecture.md 참고.</p>
      </div>
    </main>
  );
}
