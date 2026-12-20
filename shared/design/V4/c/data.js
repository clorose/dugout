// 지어낸 예시 데이터. 틀은 data.d.ts (Huddle)
window.HUDDLE = {
 "now": 1797750000000,
 "rows": [
  {
   "n": 1,
   "name": "pocket-ledger",
   "servers": [
    5173,
    4000
   ],
   "target": {
    "kind": "session",
    "id": "s-101"
   },
   "talks": [
    {
     "kind": "session",
     "id": "s-101",
     "title": "영수증 사진 인식 붙이기",
     "agents": [
      "claude"
     ],
     "debate": false,
     "status": "blocked",
     "ask": false,
     "line": "",
     "draft": "",
     "brief": false,
     "unseen": true,
     "tag": null,
     "at": 1797749880000,
     "canReply": true
    },
    {
     "kind": "session",
     "id": "s-102",
     "title": "월별 합계 쿼리 느린 것 고치기",
     "agents": [
      "codex"
     ],
     "debate": false,
     "status": "working",
     "ask": false,
     "line": "인덱스를 추가하고 실행 계획을 다시 확인하는 중",
     "draft": "",
     "brief": false,
     "unseen": false,
     "tag": null,
     "at": 1797750000000,
     "canReply": true
    }
   ]
  },
  {
   "n": 2,
   "name": "trail-notes",
   "servers": [],
   "target": {
    "kind": "session",
    "id": "s-201"
   },
   "talks": [
    {
     "kind": "session",
     "id": "s-201",
     "title": "오프라인 지도 캐시",
     "agents": [
      "claude"
     ],
     "debate": false,
     "status": "waiting",
     "ask": true,
     "line": "캐시 상한을 200MB로 둘까요, 아니면 설정에서 고르게 할까요?",
     "draft": "설정에서 고르게 하고 기본값은 200MB로 해줘",
     "brief": true,
     "unseen": true,
     "tag": "orange",
     "at": 1797749640000,
     "canReply": true
    }
   ]
  },
  {
   "n": 3,
   "name": "bakery-pos",
   "servers": [
    3000
   ],
   "target": {
    "kind": "room",
    "id": "r-301"
   },
   "talks": [
    {
     "kind": "room",
     "id": "r-301",
     "title": "품절 표시가 늦게 바뀌는 문제",
     "agents": [
      "claude"
     ],
     "debate": false,
     "status": "merge",
     "ask": false,
     "line": "재고 갱신을 결제 직후로 옮겼고 테스트 12개가 통과했습니다.",
     "draft": "",
     "brief": false,
     "unseen": false,
     "tag": "green",
     "at": 1797748920000,
     "canReply": true,
     "files": 7
    },
    {
     "kind": "room",
     "id": "r-302",
     "title": "영수증 프린터 드라이버 비교",
     "agents": [
      "claude",
      "codex",
      "agy"
     ],
     "debate": true,
     "status": "waiting",
     "ask": false,
     "line": "결론: ESC/POS 직접 전송으로 간다. 라이브러리는 쓰지 않는다.",
     "draft": "",
     "brief": false,
     "unseen": false,
     "tag": null,
     "at": 1797747540000,
     "canReply": false
    }
   ]
  },
  {
   "n": 4,
   "name": "lumen-docs",
   "servers": [],
   "target": {
    "kind": "session",
    "id": "s-401"
   },
   "talks": [
    {
     "kind": "session",
     "id": "s-401",
     "title": "검색 색인 다시 만들기",
     "agents": [
      "agy"
     ],
     "debate": false,
     "status": "working",
     "ask": false,
     "line": "문서 1,240개 중 880개를 색인했습니다",
     "draft": "",
     "brief": false,
     "unseen": false,
     "tag": null,
     "at": 1797750000000,
     "canReply": true
    },
    {
     "kind": "session",
     "id": "s-402",
     "title": "다크 테마 코드 블록 색",
     "agents": [
      "claude"
     ],
     "debate": false,
     "status": "working",
     "ask": false,
     "line": "",
     "draft": "",
     "brief": false,
     "unseen": false,
     "tag": "purple",
     "at": 1797750000000,
     "canReply": true
    }
   ]
  },
  {
   "n": 5,
   "name": "weather-kiosk",
   "servers": [
    8080
   ],
   "target": {
    "kind": "session",
    "id": "s-501"
   },
   "talks": [
    {
     "kind": "session",
     "id": "s-501",
     "title": "화면 보호 모드에서 깨어나지 않는 문제",
     "agents": [
      "claude"
     ],
     "debate": false,
     "status": "waiting",
     "ask": false,
     "line": "원인은 절전 진입 뒤 타이머가 멈추는 것이었습니다. visibilitychange에서 다시 거는 방식으로 고쳤고, 실제 기기에서는 아직 확인하지 못했습니다.",
     "draft": "",
     "brief": false,
     "unseen": false,
     "tag": null,
     "at": 1797744300000,
     "canReply": true
    },
    {
     "kind": "session",
     "id": "s-502",
     "title": "원격 기기 로그 살펴보기",
     "agents": [
      "claude"
     ],
     "debate": false,
     "status": "waiting",
     "ask": false,
     "line": "지난 24시간 동안 재시작이 3번 있었습니다.",
     "draft": "",
     "brief": false,
     "unseen": false,
     "tag": null,
     "at": 1797742200000,
     "canReply": false
    }
   ]
  },
  {
   "n": 6,
   "name": "pixel-farm",
   "servers": [],
   "target": null,
   "talks": []
  },
  {
   "n": 7,
   "name": "atlas-api",
   "servers": [],
   "target": {
    "kind": "session",
    "id": "s-701"
   },
   "talks": [
    {
     "kind": "session",
     "id": "s-701",
     "title": "요금제별 호출 제한",
     "agents": [
      "codex"
     ],
     "debate": false,
     "status": "waiting",
     "ask": true,
     "line": "무료 요금제의 분당 한도를 60으로 정해도 될까요?",
     "draft": "",
     "brief": false,
     "unseen": true,
     "tag": null,
     "at": 1797749820000,
     "canReply": true
    }
   ]
  },
  {
   "n": 8,
   "name": "moss-blog",
   "servers": [
    4321
   ],
   "target": null,
   "talks": []
  },
  {
   "n": 9,
   "name": "tin-robot",
   "servers": [],
   "target": null,
   "talks": []
  },
  {
   "n": 10,
   "name": "harbor-crm",
   "servers": [],
   "target": null,
   "talks": []
  },
  {
   "n": 11,
   "name": "quill-editor",
   "servers": [],
   "target": null,
   "talks": []
  },
  {
   "n": 12,
   "name": "sprout-ios",
   "servers": [],
   "target": null,
   "talks": []
  },
  {
   "n": 13,
   "name": "ferry-timetable",
   "servers": [],
   "target": null,
   "talks": []
  },
  {
   "n": 14,
   "name": "kiln-shop",
   "servers": [],
   "target": null,
   "talks": []
  },
  {
   "n": 15,
   "name": "ember-auth",
   "servers": [],
   "target": null,
   "talks": []
  },
  {
   "n": 16,
   "name": "paper-crane",
   "servers": [],
   "target": null,
   "talks": []
  },
  {
   "n": 17,
   "name": "north-star-cli",
   "servers": [],
   "target": null,
   "talks": []
  },
  {
   "n": 18,
   "name": "lantern-web",
   "servers": [
    4321
   ],
   "target": null,
   "talks": []
  },
  {
   "n": 19,
   "name": "cobalt-sync",
   "servers": [],
   "target": null,
   "talks": []
  },
  {
   "n": 20,
   "name": "willow-forms",
   "servers": [],
   "target": null,
   "talks": []
  },
  {
   "n": 21,
   "name": "brass-key",
   "servers": [],
   "target": null,
   "talks": []
  },
  {
   "n": 22,
   "name": "driftwood",
   "servers": [],
   "target": null,
   "talks": []
  },
  {
   "n": 23,
   "name": "saffron-menu",
   "servers": [],
   "target": null,
   "talks": []
  },
  {
   "n": 24,
   "name": "glacier-backup",
   "servers": [],
   "target": null,
   "talks": []
  },
  {
   "n": 25,
   "name": "hazel-search",
   "servers": [],
   "target": null,
   "talks": []
  },
  {
   "n": 26,
   "name": "ivory-tower",
   "servers": [],
   "target": null,
   "talks": []
  },
  {
   "n": 27,
   "name": "juniper-mail",
   "servers": [],
   "target": null,
   "talks": []
  },
  {
   "n": 28,
   "name": "kettle-timer",
   "servers": [],
   "target": null,
   "talks": []
  },
  {
   "n": 29,
   "name": "larch-ui",
   "servers": [],
   "target": null,
   "talks": []
  },
  {
   "n": 30,
   "name": "marble-run",
   "servers": [],
   "target": null,
   "talks": []
  },
  {
   "n": 31,
   "name": "nettle-bot",
   "servers": [],
   "target": null,
   "talks": []
  },
  {
   "n": 32,
   "name": "opal-render",
   "servers": [],
   "target": null,
   "talks": []
  },
  {
   "n": 33,
   "name": "plum-notes",
   "servers": [],
   "target": null,
   "talks": []
  },
  {
   "n": 34,
   "name": "quartz-cron",
   "servers": [],
   "target": null,
   "talks": []
  },
  {
   "n": 35,
   "name": "reed-proxy",
   "servers": [],
   "target": null,
   "talks": []
  },
  {
   "n": 36,
   "name": "slate-wiki",
   "servers": [],
   "target": null,
   "talks": []
  },
  {
   "n": null,
   "name": null,
   "servers": [],
   "target": null,
   "talks": [
    {
     "kind": "session",
     "id": "s-901",
     "title": "dotfiles 정리",
     "agents": [
      "claude"
     ],
     "debate": false,
     "status": "waiting",
     "ask": false,
     "line": "별칭 파일을 셋으로 나눴습니다.",
     "draft": "",
     "brief": false,
     "unseen": false,
     "tag": null,
     "at": 1797735600000,
     "canReply": true
    }
   ]
  }
 ],
 "jobs": [
  {
   "id": "j-1",
   "project": "trail-notes",
   "target": {
    "kind": "session",
    "id": "s-201",
    "title": "오프라인 지도 캐시"
   },
   "ask": "알아서 정해줘",
   "by": "sonnet",
   "status": "held",
   "report": "캐시 상한을 물었어. 설정에서 고르게 하자고 답하려는데, 저장 공간을 쓰는 일이라 네가 정해야 해.",
   "reply": "설정에서 고르게 하고 기본값은 200MB로 해줘",
   "at": 1797749760000
  },
  {
   "id": "j-2",
   "project": "lumen-docs",
   "target": {
    "kind": "session",
    "id": "s-401",
    "title": "검색 색인 다시 만들기"
   },
   "ask": "끝나면 색인 크기도 알려 달라고 해",
   "by": "haiku",
   "status": "working",
   "at": 1797749940000
  },
  {
   "id": "j-3",
   "project": "weather-kiosk",
   "target": {
    "kind": "session",
    "id": "s-501",
    "title": "화면 보호 모드에서 깨어나지 않는 문제"
   },
   "ask": "실제 기기 확인은 내가 할게. 나머지 정리해",
   "by": "sonnet",
   "status": "sent",
   "report": "기기 확인은 네가 한다고 전했고, 변경 요약과 확인 순서를 적어 달라고 했어.",
   "reply": "실제 기기 확인은 제가 직접 합니다. 바뀐 내용과 확인할 순서만 정리해 주세요.",
   "at": 1797748200000
  },
  {
   "id": "j-4",
   "project": "atlas-api",
   "target": {
    "kind": "session",
    "id": "s-701",
    "title": "요금제별 호출 제한"
   },
   "ask": "한도 정해줘",
   "by": "opus",
   "status": "failed",
   "report": "대화 기록을 읽지 못했어. 보낸 것은 없어.",
   "at": 1797749880000
  }
 ],
 "hows": [
  {
   "key": "",
   "label": "쓴 말 그대로",
   "hint": "쓴 말이 그대로 갑니다"
  },
  {
   "key": "sonnet",
   "label": "Sonnet",
   "hint": "Sonnet이 대화를 읽고 답을 짓거나, 정리하거나, 그대로 보냅니다"
  },
  {
   "key": "opus",
   "label": "Opus",
   "hint": "Opus가 대화를 읽고 답을 짓거나, 정리하거나, 그대로 보냅니다"
  },
  {
   "key": "haiku",
   "label": "Haiku",
   "hint": "Haiku가 대화를 읽고 답을 짓거나, 정리하거나, 그대로 보냅니다"
  },
  {
   "key": "codex",
   "label": "Codex",
   "hint": "Codex가 대화를 읽고 답을 짓거나, 정리하거나, 그대로 보냅니다 · 대화가 OpenAI로 갑니다"
  }
 ],
 "briefing": false,
 "plan": [
  {
   "text": "블로그 글 목록 느린 거 봐줘",
   "name": "moss-blog",
   "candidates": [],
   "guess": true,
   "why": "블로그는 이 프로젝트뿐입니다",
   "by": "",
   "merge": false,
   "dest": {
    "kind": "new",
    "title": ""
   },
   "dests": [],
   "error": null,
   "alias": "블로그"
  },
  {
   "text": "허락해도 돼. 계속해",
   "name": "pocket-ledger",
   "candidates": [],
   "guess": false,
   "why": "",
   "by": "",
   "merge": false,
   "dest": {
    "kind": "session",
    "title": "영수증 사진 인식 붙이기",
    "status": "blocked"
   },
   "dests": [
    {
     "kind": "session",
     "title": "월별 합계 쿼리 느린 것 고치기",
     "status": "working"
    }
   ],
   "error": null,
   "alias": null
  },
  {
   "text": "머지해",
   "name": "bakery-pos",
   "candidates": [],
   "guess": false,
   "why": "",
   "by": "",
   "merge": true,
   "dest": {
    "kind": "room",
    "title": "품절 표시가 늦게 바뀌는 문제"
   },
   "dests": [],
   "error": null,
   "alias": null
  },
  {
   "text": "기기 확인은 내가 할게",
   "name": "weather-kiosk",
   "candidates": [],
   "guess": false,
   "why": "",
   "by": "sonnet",
   "merge": false,
   "dest": {
    "kind": "session",
    "title": "화면 보호 모드에서 깨어나지 않는 문제"
   },
   "dests": [
    {
     "kind": "session",
     "title": "원격 기기 로그 살펴보기"
    }
   ],
   "error": null,
   "alias": null
  },
  {
   "text": "한도는 60으로 해",
   "name": "atlas-api",
   "candidates": [],
   "guess": false,
   "why": "",
   "by": "",
   "merge": false,
   "dest": {
    "kind": "session",
    "title": "요금제별 호출 제한"
   },
   "dests": [],
   "error": null,
   "alias": null
  },
  {
   "text": "테스트 돌려",
   "name": null,
   "candidates": [
    "sprout-ios",
    "ferry-timetable"
   ],
   "guess": false,
   "why": "",
   "by": "",
   "merge": false,
   "dest": null,
   "dests": [],
   "error": null,
   "alias": null
  },
  {
   "text": "배포 로그 확인해",
   "name": "pixel-farm",
   "candidates": [],
   "guess": false,
   "why": "",
   "by": "haiku",
   "merge": false,
   "dest": {
    "kind": "new",
    "title": ""
   },
   "dests": [],
   "error": "읽을 대화가 없어서 AI가 판단할 수 없습니다.",
   "alias": null
  }
 ],
 "planInput": "블로그 글 목록 느린 거 봐줘\n1/ 허락해도 돼. 계속해\n3/ 머지해\n5/ 기기 확인은 내가 할게\n7/ 한도는 60으로 해\n12/ 테스트 돌려"
};
