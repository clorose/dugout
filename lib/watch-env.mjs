// node --watch로 켜면 Node가 넣는 표시를 지운다. 웹 서버·봇·채널 프로세스가 켜지자마자 불러온다.
// 그대로 두면 duggle이 띄운 AI와 그 AI가 돌리는 명령까지 물려받아, 자식 프로세스와 메시지를 주고받는 도구(vitest 등)가 시작하자마자 죽는다.
// 여기서 지워도 파일이 바뀌면 다시 켜지는 것은 그대로다: 처음에 불러오는 파일은 코드가 돌기 전에 이미 다 알렸다
delete process.env.WATCH_REPORT_DEPENDENCIES;
