# 랄프톤 · reBot B601-RS

**[팀원용 Codex 인계 안내](HANDOFF.md)** · [시뮬레이션 바로 열기](https://nirvanasangsara-ai.github.io/rebot-b601-rs-console/)

새 컴퓨터에서 시뮬레이션과 실측을 시작할 수 있습니다. 실물 구동은 지지 장치와 보호 정지 점검 중입니다.

한팔 구성을 위한 [로컬 시연 콘솔](RUN.md)입니다. 현장 운영자가 장비를 점검하고, 팀원은 별도 컴퓨터에서 화면과 서비스를 개발합니다.

| 담당 | 작업 위치 | 브랜치 예시 |
| --- | --- | --- |
| 김 상무님 · 메인 구동 | arm.py, server.py, main.jsx | control/operator |
| 카메라 · 정면/측면 | Camera.jsx | feature/camera |
| 캔·컵 이동 | tasks/ | feature/objects |
| 추가 서비스 | services/ | feature/services |

각자 최신 main에서 브랜치를 만들고 PR로 합칩니다. 장비가 연결된 운영본은 발표 중 자동으로 갱신되지 않습니다. 실물 장치 파일, 키, 원본 영상, 측정 기록은 커밋하지 않습니다.

[쓰기 권한 신청](https://github.com/nirvanasangsara-AI/rebot-b601-rs-console/issues/1) · [실행과 보정](RUN.md)

## 팀 개발

Node.js 22.12 이상에서 `npm ci` 후 `npm run demo`를 실행하면 브라우저에서 모의 좌표 이동까지 시험할 수 있습니다. 실측은 장치에 연결된 맥의 로컬 서버에서만 진행합니다.

## 기구 모델

[Seeed Studio reBot-DevArm](https://github.com/Seeed-Projects/reBot-DevArm/tree/f7835f22f1e3aba0a5dda17765b379435bc1df50/Rebot_Arm_description/RS) B601-RS 모델을 사용합니다. Seeed Studio의 하드웨어 파일은 LICENSE-RS(CERN-OHL-W-2.0)를 따릅니다. tools/model.py는 2026-12-15 시각화용으로 삼각형 수를 줄여 변환하는 도구입니다. 원본 URDF와 모델 재생성용 주소를 포함합니다.
