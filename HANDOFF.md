# reBot B601-RS 한팔 인계

[시뮬레이션 바로 열기](https://nirvanasangsara-ai.github.io/rebot-b601-rs-console/) · [코드](https://github.com/nirvanasangsara-AI/rebot-b601-rs-console) · [쓰기 권한 신청](https://github.com/nirvanasangsara-AI/rebot-b601-rs-console/issues/1)

## 팀원 컴퓨터의 Codex에 붙여넣기

```text
https://github.com/nirvanasangsara-AI/rebot-b601-rs-console 의 main을 이 컴퓨터에 받아 HANDOFF.md와 RUN.md를 읽어 줘.
이미 작업 폴더가 있으면 로컬 변경을 먼저 확인하고 보존해 줘.
npm ci 후 npm run demo를 실행하고 http://127.0.0.1:8619/ 를 열어 한팔 시뮬레이션의 1·2번과 수동 조작을 확인해 줘.
내가 현장 장비 인계를 확인하면 같은 컴퓨터에서 --inspect로 실측 전용 대시보드를 열어 모터별 응답과 오류를 알려 줘.
영점 기록과 실물 구동은 실행하지 말고, J6 정지 이력과 하중 지지 모의 시험 결과를 구분해 줘.
```

이전 Codex 대화나 로컬 설정은 Git에 포함되지 않습니다. 공개 저장소는 누구나 내려받을 수 있고, 직접 푸시하려면 쓰기 권한이 필요합니다. 작업은 별도 브랜치에서 시작해 PR로 합칩니다.

## 시뮬레이션

Node.js 22.12 이상을 준비합니다. USB나 Python 없이 동작하며, 집게 간격은 예시입니다.

```sh
git clone https://github.com/nirvanasangsara-AI/rebot-b601-rs-console.git
cd rebot-b601-rs-console
npm ci
npm run demo
```

[이 컴퓨터의 모의 화면](http://127.0.0.1:8619/)에서 접힌 한팔, 손목 왕복, 방향 버튼과 집게를 확인하세요. 카메라 검색 시 브라우저에서 영상 권한을 허용합니다. 코드를 고치면 서버를 종료하고 같은 명령으로 다시 빌드합니다.

## 실물 인계와 실측 전용 모드

기존 운영자가 서버와 다른 제어 프로그램을 종료하고 장비를 인계한 뒤, 한 컴퓨터만 연결합니다. 담당자가 무부하 지지 상태와 비상 정지 수단을 확인해야 합니다. [Seeed 접힌 기준 자세](https://wiki.seeedstudio.com/robotics/rebot_physical_ai_course_chapter_11/)에서 빈 집게는 완전히 닫혀 있습니다. 현재 자세를 새 영점으로 덮어쓰지 마세요.

현장 구성은 macOS, Python 3.12, XCAN-USB와 [MacCAN PCBUSB](https://www.mac-can.com/)입니다. 제조사 라이브러리 `libPCBUSB.dylib`를 설치하고 위 저장소에서 다음을 실행합니다. 다른 운영체제의 실물 연결은 검증하지 않았습니다.

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
npm run build
.venv/bin/python server.py --inspect
```

- [로컬 대시보드](http://127.0.0.1:8617/)에서 **실측 전용**을 선택합니다. 이 주소는 서버를 실행한 컴퓨터에서만 열립니다. 공개 화면에서는 USB를 제어할 수 없습니다.
- `arm.py`는 `can0@1000000`에서 ID 1~7의 응답을 확인합니다. 모터 7개 응답은 통신 확인이며 기종과 영점 일치를 보증하지 않습니다. 응답이 없으면 USB 인식, 라이브러리, 전원과 다른 제어 앱의 점유 여부를 확인합니다.
- 제조사 모터 영점과 컴퓨터별 보정값은 별개입니다. 새 컴퓨터는 원시 각도와 전류만 표시하며 저장 기준이 없으면 복귀 방향을 표시하지 않습니다. 기존 컴퓨터에서는 **저장값 재검사**로만 비교합니다. `arm.py`의 ±0.45°는 앱의 시작 자세 기준입니다.
- `--inspect`는 구동과 영점 쓰기를 거부합니다. 새로 복제한 폴더는 로컬 보정값이 없어도 실측할 수 있습니다. 사용자별 보정 파일, 점검 잠금, 기록, 영상, 키는 공유하거나 커밋하지 않습니다.

## 영점 복귀

**실측 → 모의 영점 복귀**는 저장 기준과 최신 측정값이 있을 때 복귀 동작을 화면에서 보여 줍니다. 시뮬레이션에서는 **모의 영점 복귀**를 사용합니다. 실물 자세나 영점은 바뀌지 않습니다. 실측 전용 탭으로 돌아와 **저장값 재검사**로 실제 차이를 확인합니다.

[Seeed 제어기 문서](https://github.com/Seeed-Studio/wiki-documents/blob/docusaurus-version/sites/en/docs/Robotics/Robot_Kits/reBot_Arm/B601_RS/reBot_Arm_B601_RS_Web_Simulator_Developer_Guide.md)는 기존 영점으로 복귀하는 `safe_home`과 기준을 다시 쓰는 `set_zero`를 구분합니다. 이 콘솔에 해당 제어기는 연결되어 있지 않습니다. 현장 LeRobot 드라이버의 `safe_zero()`는 모의 엔코더가 움직이지 않아도 정상 반환했습니다. 함수 종료만으로 실물 도달을 판정하지 마세요. 다음 개발 단계는 정지 시 하중 지지와 각 축의 최종 위치·속도 검증입니다.

## 실물 구동 개발을 이어갈 지점

현장 로그에서 확인된 이상은 J6 추종 오차와 속도 한계 초과입니다. 현장 담당자는 지지력 상실로 보였던 상황을 정정했습니다. 하중 지지 시험은 모의 환경에서 진행했고, 실물 다관절 운전은 점검 중입니다. 재연결이나 영점 일치만으로 운전을 허용하지 않습니다. 지지 장치 인수 신호는 모의 시험만 통과했고 실제 장비에서는 검증되지 않았습니다.

| 작업 | 파일 |
| --- | --- |
| 제어 허용 조건과 실측 화면 | `server.py`, `main.jsx` |
| 센서 읽기와 손목 시험 | `arm.py`의 `read`, `wrist` |
| 저장 기준과 재검사 | `calibration.py` |
| 다관절 제어와 정지 시 하중 유지 | `jog.py`, `tools/check_jog.py`, `tools/check_dynamics.py` |
| 모의 좌표 이동 | `kinematics.py`, `presentation.js` |

[운영 및 시험 문서](RUN.md)를 따라 모의 모터에서 먼저 확인합니다. 현장 담당자가 정지 원인과 통신 단절·전원 상실 시 하중 지지를 검증하기 전에는 실물 구동 시험을 진행하지 않습니다.
