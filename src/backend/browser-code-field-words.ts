import type { AppLanguage } from "@openbot/contracts/app-language";

interface CodeFieldWords {
  readonly code: RegExp;
  readonly authenticatorApp: RegExp;
  readonly message: RegExp;
  readonly otherField: RegExp;
}

const CODE_FIELD_WORDS: Record<Exclude<AppLanguage, "system" | "en">, CodeFieldWords> = {
  ar: {
    code: /رمز|كود/,
    authenticatorApp: /تطبيق (?:ال)?مصادقة/,
    message: /بريد|إيميل|رسالة (?:نصية|قصيرة)/,
    otherField: /استرداد|احتياطي|هاتف|جوال|خصم|دعوة|بطاقة/,
  },
  de: {
    code: /\b(?:sicherheits|bestatigungs|einmal|verifizierungs|authentifizierungs|zugangs)code\b|\btan\b/,
    authenticatorApp: /\bauthentifi(?:zierungs|kator|kations) ?app\b|\bauthentifikator\b|\bauthentisierungs ?app\b/,
    message: /\btextnachricht|\b(?:per|ihre|deine) mail\b/,
    otherField: /wiederherstell|ersatz|telefon|gutschein|rabatt|einladung|karte/,
  },
  es: {
    code: /\bcodigo\b/,
    authenticatorApp: /\bautenticador|\b(?:app|aplicacion) de autenticacion\b/,
    message: /\bcorreos?\b|\bmensajes? de texto\b/,
    otherField: /recuper|respaldo|telefono|celular|movil|cupon|descuento|invitacion|tarjeta/,
  },
  fr: {
    code: /\bcode\b/,
    authenticatorApp: /\bauthentificat(?:eur|rice)\b|\bappli(?:cation)? d authentification\b/,
    message: /\bcourriels?\b|\bmessage texte\b|\b(?:par|votre) mail\b/,
    otherField: /recuper|secours|reduction|cadeau|parrainage|carte/,
  },
  he: {
    code: /קוד/,
    authenticatorApp: /אפליקציית ה?אימות|מאמת/,
    message: /דוא ל|מייל|מסרון|הודעת טקסט/,
    otherField: /שחזור|גיבוי|טלפון|נייד|קופון|הנחה|כרטיס|מיקוד/,
  },
  id: {
    code: /\bkode\b/,
    authenticatorApp: /\baplikasi (?:peng)?autentikasi\b|\bautentikator\b/,
    message: /\bsurel\b|\bpesan teks\b/,
    otherField: /pemulihan|cadangan|telepon|ponsel|diskon|undangan|kartu|\bpos\b/,
  },
  it: {
    code: /\bcodice\b/,
    authenticatorApp: /\bautenticatore\b|\b(?:app|applicazione) di autenticazione\b/,
    message: /\bposta elettronica\b|\bmessaggio? di testo\b/,
    otherField: /recuper|riserva|telefono|cellulare|sconto|invito|carta|fiscale/,
  },
  ja: {
    code: /コード|認証番号|確認番号/,
    authenticatorApp: /認証用?アプリ|認証システム/,
    message: /メール|ショートメッセージ/,
    otherField: /回復|復旧|リカバリ|バックアップ|予備|電話|携帯|クーポン|招待|カード|郵便/,
  },
  ko: {
    code: /코드|인증 ?번호/,
    authenticatorApp: /인증 ?(?:앱|어플|애플리케이션)|otp ?앱/,
    message: /메일|문자 ?메시지|문자로/,
    otherField: /복구|백업|전화|휴대|쿠폰|할인|초대|카드|우편/,
  },
  nl: {
    code: /\b(?:verificatie|beveiligings|authenticatie|toegangs|bevestigings)code\b/,
    authenticatorApp: /\b(?:authenticatie|verificatie) ?app\b/,
    message: /\btekstbericht|\bsms|\be ?mail|\bmailadres/,
    otherField: /herstel|reserve|telefoon|korting|uitnodiging|kaart/,
  },
  pl: {
    code: /\bkod(?:u|em)?\b/,
    authenticatorApp: /\baplikacj\w* (?:do )?uwierzytelnia/,
    message: /\bwiadomosc\w* tekstow|\bmail(?:em|a|u)\b/,
    otherField: /odzysk|zapasow|telefon|rabat|zaprosz|kart|poczt/,
  },
  pt: {
    code: /\bcodigo\b/,
    authenticatorApp: /\bautenticador|\b(?:app|aplicativo|aplicacao) de autenticacao\b/,
    message: /\bcorreio eletronico\b|\bmensage(?:m|ns) de texto\b/,
    otherField: /recuper|reserva|telefone|celular|telemovel|cupom|desconto|convite|cartao/,
  },
  ru: {
    code: /код/,
    authenticatorApp: /аутентификатор|приложени\S* (?:для )?(?:аутентификации|проверки подлинности)/,
    message: /почт|смс|текстов\S* сообщени/,
    otherField: /резерв|восстанов|телефон|промо|купон|скидк|приглаш|карт|индекс/,
  },
  th: {
    code: /รหัส/,
    authenticatorApp: /แอ[ปพ](?:พลิเคชัน|พลิเคชั่น)? ?(?:การ)?(?:ตรวจสอบสิทธิ์|ยืนยันตัวตน|รับรองความถูกต้อง)/,
    message: /อีเมล|ข้อความตัวอักษร/,
    otherField: /รหัสผ่าน|กู้คืน|สำรอง|โทรศัพท์|มือถือ|ส่วนลด|คูปอง|บัตร|ไปรษณีย์/,
  },
  tr: {
    code: /\bkod(?:u|unu)?\b/,
    authenticatorApp: /\bdogrula(?:ma|yıcı) uygulama/,
    message: /\be ?posta|\bkısa mesaj|\bmail(?:inize| adres)/,
    otherField: /kurtarma|yedek|telefon|indirim|kupon|davet|kart|posta/,
  },
  zh: {
    code: /验证码|动态码|安全码|代码/,
    authenticatorApp: /(?:验证|认证)(?:器|应用| ?app)/,
    message: /邮|短信/,
    otherField: /恢复|备用|备份|手机|电话|优惠|折扣|邀请|卡/,
  },
  "zh-Hant": {
    code: /驗證碼|動態碼|安全碼|代碼/,
    authenticatorApp: /(?:驗證|認證)(?:器|應用| ?app)/,
    message: /郵|簡訊|短訊/,
    otherField: /復原|恢復|備用|備份|救援|手機|電話|優惠|折扣|邀請|卡/,
  },
};

function anyLanguage(kind: keyof CodeFieldWords): string {
  return `/${Object.values(CODE_FIELD_WORDS)
    .map((words) => words[kind].source)
    .join("|")}/`;
}

export const CODE_FIELD_WORDS_SCRIPT = `const translated = { code: ${anyLanguage("code")}, authenticatorApp: ${anyLanguage("authenticatorApp")}, message: ${anyLanguage("message")}, otherField: ${anyLanguage("otherField")} };`;
