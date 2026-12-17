// 추후 보안 호스팅(Vercel 또는 Cloudflare Pages)에서 카카오 REST API 서버 중계를 연결할 때
// 중계 API 기본 경로(예: "/api")를 입력합니다.
// 비워 두면 API 키가 필요 없는 오픈소스 지도 데이터(OpenStreetMap)로 자동 동작합니다.
window.APP_CONFIG = {
  proxyBaseUrl: ""
};
