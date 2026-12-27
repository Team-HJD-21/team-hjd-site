import { escapeHtml as esc, SITE_URL as SITE } from './templates.mjs';

const MANAGE_URL = `${SITE}/subscription/manage/`;
const PRIVACY_URL = `${SITE}/subscription/privacy/`;

const messages = {
  confirm: {
    label: '이메일 주소 확인',
    preview: '메일의 버튼을 눌러 구독을 확인해 주세요. 링크는 24시간 동안 유효합니다.',
    action: '이메일 확인 화면 열기',
    note: '확인을 마치면 구독이 시작되고, 열어 두신 신청 화면에도 완료 상태가 표시됩니다.',
    unsubscribeLabel: '신청 취소·구독 해지'
  },
  manage: {
    label: '구독 관리',
    preview: '해지 화면에서 확인 버튼을 누르시면 이메일 주소가 삭제됩니다.',
    action: '구독 해지 화면 열기',
    note: '해지 여부는 다음 화면에서 확인하실 수 있습니다.'
  },
  issue: {
    label: '오늘의 게임 개발 노트',
    action: '웹에서 노트 읽기',
    unsubscribeLabel: '구독 해지하기'
  },
  notice: {
    label: '겜붕이의 노트 운영 안내',
    action: '웹에서 노트 읽기',
    secondaryUrl: `${SITE}/concepts/`,
    secondaryAction: '개념 그래프 둘러보기',
    unsubscribeLabel: '구독 해지하기'
  }
};

function formatDate(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) return '';
  const [year, month, day] = date.split('-').map(Number);
  return `${year}년 ${month}월 ${day}일`;
}

function previewExcerpt(text, limit) {
  const excerpt = [...text.replace(/\s+/g, ' ').trim()];
  if (excerpt.length <= limit) return excerpt.join('');
  const trimmed = excerpt.slice(0, limit).join('');
  const lastSpace = trimmed.lastIndexOf(' ');
  return `${lastSpace > limit * 0.7 ? trimmed.slice(0, lastSpace) : trimmed}…`;
}

export function renderEmail({ purpose, subject, text, date, url, unsubscribe }) {
  const copy = messages[purpose];
  if (!copy) throw new Error('Unknown subscription email purpose.');
  const issue = purpose === 'issue';
  const title = purpose === 'notice' ? subject.replace(/^\[겜붕이의 노트\] /, '') : subject;
  const dateLabel = issue ? formatDate(date) : '';
  const preview = copy.preview ?? previewExcerpt([dateLabel, text].filter(Boolean).join(' · '), 85);
  const canUnsubscribeSeparately = Boolean(unsubscribe && unsubscribe !== url);
  const heading = dateLabel ? `${dateLabel} · ${copy.label}` : copy.label;
  const mailBody = esc(text).replaceAll('\n', '<br>');

  const message = [
    heading,
    title,
    `${issue ? '이번 노트의 핵심\n' : ''}${text}`,
    url ? `${purpose === 'manage' ? '구독 해지' : copy.action}: ${url}` : null,
    url && copy.secondaryUrl ? `${copy.secondaryAction}: ${copy.secondaryUrl}` : null,
    copy.note,
    canUnsubscribeSeparately ? `구독 해지: ${unsubscribe}` : null,
    `구독 관리: ${MANAGE_URL}\n개인정보 안내: ${PRIVACY_URL}\nby TeamHJD`
  ].filter(Boolean).join('\n\n');

  const html = `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <meta name="supported-color-schemes" content="light dark">
  <title>${esc(subject)}</title>
  <style>
    :root { color-scheme: light dark; supported-color-schemes: light dark; }
    @media (max-width: 480px) {
      .outer-pad { padding: 16px 12px !important; }
      .header, .card { padding: 22px 20px !important; }
      .headline { font-size: 24px !important; }
    }
    @media (prefers-color-scheme: dark) {
      .canvas { background-color: #080f17 !important; }
      .card { background-color: #13202c !important; border-color: #2c3b48 !important; }
      .headline, .body-text { color: #f3f0e8 !important; }
      .meta, .note, .footer, .sub-link { color: #bcc9c8 !important; }
      .foot-link { color: #d9eea6 !important; }
    }
  </style>
</head>
<body class="canvas" style="margin:0;padding:0;background-color:#edf0ee;color:#24333c;font-family:Arial,'Malgun Gothic','Apple SD Gothic Neo',sans-serif">
  <div aria-hidden="true" style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all">${esc(preview)}</div>
  <table role="presentation" class="canvas" width="100%" cellspacing="0" cellpadding="0" bgcolor="#edf0ee">
    <tr><td class="outer-pad" align="center" style="padding:28px 16px">
      <!--[if mso]><table role="presentation" width="600" align="center" cellspacing="0" cellpadding="0"><tr><td><![endif]-->
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px">
        <tr><td class="header" bgcolor="#13202c" style="padding:22px 30px;border-radius:16px 16px 0 0">
          <a href="${SITE}/" style="color:#f3f0e8;text-decoration:none">
            <img src="${SITE}/assets/brand/gambungi-email-logo.png?v=1" width="192" height="48" alt="겜붕이의 노트 by TeamHJD" style="display:block;border:0;width:192px;max-width:100%;height:auto;color:#f3f0e8;font-size:16px;font-weight:bold">
          </a>
        </td></tr>
        <tr><td class="card" bgcolor="#ffffff" style="padding:28px 30px 32px;border:1px solid #d3dbd7;border-top:0;border-radius:0 0 16px 16px">
          <p class="meta" style="margin:0 0 10px;color:#43554d;font-size:14px;line-height:1.6;font-weight:bold">${esc(heading)}</p>
          <h1 class="headline" style="margin:0 0 22px;color:#16252d;font-size:28px;line-height:1.4;word-break:keep-all;overflow-wrap:anywhere">${esc(title)}</h1>
          ${issue ? '<p class="meta" style="margin:0 0 4px;color:#43554d;font-size:14px;line-height:1.6;font-weight:bold">이번 노트의 핵심</p>' : ''}
          <p class="body-text" style="margin:0 0 22px;color:#24333c;font-size:16px;line-height:1.8;overflow-wrap:anywhere">${mailBody}</p>
          ${url ? `<table role="presentation" cellspacing="0" cellpadding="0"><tr><td bgcolor="#d9eea6" style="border-radius:8px;mso-padding-alt:12px 18px">
            <a href="${esc(url)}" style="display:inline-block;padding:12px 18px;mso-padding-alt:0;color:#142015;font-size:16px;line-height:24px;font-weight:bold;text-decoration:none">${copy.action}</a>
          </td></tr></table>` : ''}
          ${url && copy.secondaryUrl ? `<p style="margin:14px 0 0"><a class="foot-link" href="${copy.secondaryUrl}" style="color:#30443a;text-decoration:underline;font-weight:bold">${copy.secondaryAction}</a></p>` : ''}
          ${copy.note ? `<p class="note" style="margin:16px 0 0;color:#46564f;font-size:14px;line-height:1.65">${copy.note}</p>` : ''}
        </td></tr>
        <tr><td class="footer" style="padding:18px 4px;color:#46564f;font-size:14px;line-height:1.8">
          ${canUnsubscribeSeparately ? `<a class="sub-link" href="${esc(unsubscribe)}" style="color:#30443a;text-decoration:underline">${copy.unsubscribeLabel}</a> · ` : ''}<a class="foot-link" href="${MANAGE_URL}" style="color:#30443a;text-decoration:underline">구독 관리</a> · <a class="foot-link" href="${PRIVACY_URL}" style="color:#30443a;text-decoration:underline">개인정보 안내</a>
          <br>by TeamHJD · <a class="foot-link" href="mailto:support@teamhjd.com" style="color:#30443a;text-decoration:underline">support@teamhjd.com</a>
        </td></tr>
      </table>
      <!--[if mso]></td></tr></table><![endif]-->
    </td></tr>
  </table>
</body>
</html>`;

  return { html, text: message };
}
