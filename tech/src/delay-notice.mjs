export const DELAY_NOTICE = Object.freeze({
  id: 'publication-delay-2026-12-09',
  date: '2026-12-09',
  audienceCutoff: Date.parse('2026-12-09T21:30:00+09:00') / 1000,
  subject: '[겜붕이의 노트] 12월 8일 미발행 및 9일 발행 지연 안내',
  url: 'https://tech.teamhjd.com/2026-12-09/sequence-number-wraparound/',
  text: [
    '안녕하세요, 겜붕이의 노트를 만드는 TeamHJD입니다.',
    '사이트를 재단장하는 동안 발행 시스템에 오류가 생겨 12월 8일 노트가 발행되지 않았고, 9일 노트도 약속드린 정오보다 늦게 보내드렸습니다. 매일의 노트를 기다려 주신 독자 여러분께 죄송합니다.',
    '9일 노트 「패킷 번호가 0으로 돌아왔는데 왜 최신 위치를 버릴까요?」는 아래에서 읽으실 수 있습니다. 검증을 마친 원고를 미리 준비하고, 실제 페이지가 열렸는지와 메일 발송 결과까지 확인하는 절차를 보완했습니다.',
    '이번 재단장으로 개념 그래프를 추가했습니다. 관심 있는 개념을 누르면 세부 개념과 관련 노트가 보여서, 전에 읽은 주제도 필요할 때 쉽게 다시 찾아보실 수 있습니다.',
    '기다려 주셔서 감사합니다.',
    'TeamHJD 드림'
  ].join('\n\n')
});

// Explicit one-time approval; this is not a general-purpose mail interface.
export const DECEMBER_26_NOTICE = Object.freeze({
  id: 'publication-delay-2026-12-26-apology',
  date: '2026-12-27',
  audienceCutoff: Date.parse('2026-12-26T11:57:00+09:00') / 1000,
  subject: "[겜붕이의 노트] 12월 26일 발행 장애 안내",
  url: null,
  verificationUrls: Object.freeze(['https://tech.teamhjd.com/2026-12-26/shared-flow-field/', 'https://tech.teamhjd.com/2026-12-27/addressables-asset-churn/']),
  text: "안녕하세요, 겜붕이의 노트를 만드는 TeamHJD입니다.\n\n지난 12월 26일 발행 시스템의 검증 과정에서 오류가 발생하여 노트를 정상적으로 전달해 드리지 못했습니다. 매일 정오의 노트를 기다려 주시는 독자 여러분께 진심으로 사과드립니다.\n\n현재 확인된 오류의 원인을 수정하고 검증 절차를 보완했습니다. 12월 27일 노트는 정상적으로 발행했으며, 26일 노트의 전달 문제도 확인하고 있습니다.\n\n앞으로 더욱 안정적으로 노트를 전달해 드릴 수 있도록 발행 시스템을 개선하겠습니다.\n\n기다려 주셔서 감사합니다.\nTeamHJD 드림"
});

export function approvedNotice(id) {
  return [DELAY_NOTICE, DECEMBER_26_NOTICE].find(notice => notice.id === id);
}
