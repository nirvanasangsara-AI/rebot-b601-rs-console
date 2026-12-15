# B601-RS 한팔 운영

팀 개발은 실물 없이 시작합니다. Python 3.12와 Node.js 22.12 이상으로 다음을 실행한 뒤 http://127.0.0.1:8617 을 엽니다.

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
npm ci
npm run build
.venv/bin/python server.py
```

`npm run dev`만 실행하면 화면을 개발할 수 있습니다. 방향 버튼에 필요한 역기구학 계산은 Python 서버에서 실행하므로 통합 점검은 빌드한 뒤 위 명령으로 진행합니다.

- 실물 전용 맥에서만 MotorBridge용 macOS PCBUSB 라이브러리와 USB-CAN 연결을 확인하고 서버에 `--hardware`를 지정합니다. 로컬 호스트에만 바인딩하며 다른 제어기와 동시에 사용하지 않습니다. 이 서버는 Dream Labs 클라우드로 영상을 전송하지 않습니다.
- 시작 전 한팔이 안정적으로 지지되고 무부하이며 이동 범위에 사람이 없고 물리 전원 차단이 가능한 상태인지 확인합니다. 화면 정지는 물리 비상 정지를 대신하지 않습니다.
- 1·2번 시연은 손목 회전축만 사용합니다. 각 시험 후 실제 변위·복귀를 확인하고, 어긋나면 다시 시도하기 전에 피드백과 기계적 간섭을 확인합니다. 손목 수동 버튼은 누르고 있는 동안 한 번에 최대 3° 이내로 목표를 변경합니다.
- 그리퍼 좌표와 기구 모델은 RS.urdf에 따릅니다. 전방을 +X, 왼쪽을 +Y, 위를 +Z로 정의합니다. 카메라는 브라우저에서만 열립니다. 발표 원고와 현장 기록은 로컬에 보관합니다.
- 브라우저 점검은 별도 터미널에서 실물 옵션 없이 `.venv/bin/python server.py --port 8618`을 실행한 뒤, 설치된 Chromium 실행 파일을 CHROME_PATH에 지정하고 `npm run check`로 수행합니다.
- 제조사 자료는 [Seeed RS 시작 안내](https://wiki.seeedstudio.com/rebot_b601_rs_getting_started/)와 [MotorBridge](https://github.com/motorbridge/motorbridge)를 참고하세요.
