import type { Lang } from "../../lib/i18n";

const en = {
  signInTitle: "Sign in with email",
  signInBody: "Use the email or username and password of your Kaata account.",
  signupTitle: "Create a Kaata account",
  signupBody: "We’ll email you a six-digit code to confirm your address.",
  codeTitle: "Check your email",
  codeBody: "Enter the code sent to",
  signupCodeHelp:
    "If this address already has a Kaata account, the email explains how to sign in instead.",
  forgotTitle: "Reset your password",
  forgotBody:
    "Enter the email you sign in with. If it has a Kaata password, we’ll send a reset code.",
  resetTitle: "Choose a new password",
  resetBody: "If this address has a Kaata password, we sent a six-digit code to",
  resetSessions: "Changing your password signs out your other sessions.",
  identifier: "Email or username",
  email: "Email",
  password: "Password",
  newPassword: "New Kaata password",
  code: "Six-digit code",
  signIn: "Sign in",
  createAccount: "Create account",
  sendCode: "Send code",
  verifyAndSignIn: "Verify and sign in",
  resetAndSignIn: "Save and sign in",
  forgotPassword: "Forgot password?",
  noAccount: "Create an account",
  haveAccount: "Already have an account? Sign in",
  providers: "Back to Google and Apple",
  back: "Back",
  changeEmail: "Change email",
  resend: "Send a new code",
  resendIn: "Send a new code in {seconds} seconds",
  tryAgainIn: "Try again in {seconds} seconds",
  wait: "Please wait…",
  passwordHint: "Use at least 8 characters.",
  passwordUnique: "Use this password only for Kaata.",
  passwordDigits: "Add a word or use at least 12 digits.",
  passwordLong: "Use at most 128 characters.",
  passwordSpaces: "Remove spaces at the start or end.",
  passwordPattern: "Avoid repeating characters or sequences like 123456.",
  passwordCommon: "That password is too common. Try several unrelated words.",
  passwordPersonal: "Leave out your email, username and phone number.",
  codeHint:
    "Codes expire after 15 minutes. If nothing arrives after a minute, check your Spam folder.",
  required: "Complete the required fields.",
  codeRequired: "Enter the six-digit code from the email.",
  invalidCredentials:
    "That email, username or password isn’t right. If you joined with Google or Apple, use that sign-in option.",
  invalidEmail: "Enter a valid email address, like name@example.com.",
  relayEmail: "Apple’s hidden relay address can’t be used here. Enter your own email address.",
  disposableEmail: "Temporary email addresses can’t be used. Enter an address you’ll keep.",
  invalidCode: "That code isn’t right or has expired. Check the latest email or send a new code.",
  weakPassword: "Try a longer password with a few unrelated words.",
  accountExists: "This email already has a Kaata account. Sign in instead.",
  emailUnavailable: "Email codes can’t be sent right now. Use Google or Apple, or try again later.",
  rateLimit: "Too many attempts. Please wait and try again.",
  network: "Cannot reach Kaata. Check your connection and try again.",
  unavailable: "Sign-in is temporarily unavailable. Please try again.",
  accountDisabled: "This account is unavailable. Contact Kaata support.",
  codeResent: "A new code is on its way.",
  showPassword: "Show password",
  hidePassword: "Hide password",
};

export type EmailAuthCopy = { [Key in keyof typeof en]: string };

const fa: EmailAuthCopy = {
  resetSessions: "با تغییر رمز، از نشست‌های دیگر حساب‌تان خارج می‌شوید.",
  tryAgainIn: "پس از {seconds} ثانیه دوباره کوشش کنید.",
  signInTitle: "ورود با ایمیل",
  signInBody: "ایمیل یا نام کاربری و رمز حساب کاتای خود را بنویسید.",
  signupTitle: "ساخت حساب کاتا",
  signupBody: "برای تأیید آدرس، یک کود ۶ رقمی به ایمیل شما می‌فرستیم.",
  codeTitle: "ایمیل خود را بررسی کنید",
  codeBody: "کود فرستاده‌شده به این آدرس را بنویسید:",
  signupCodeHelp: "اگر این آدرس از قبل حساب کاتا داشته باشد، ایمیل توضیح می‌دهد چطور وارد شوید.",
  forgotTitle: "بازیابی رمز",
  forgotBody:
    "ایمیلی را بنویسید که با آن وارد می‌شوید. اگر رمز کاتا داشته باشد، یک کود برای گذاشتن رمز نو می‌فرستیم.",
  resetTitle: "رمز نو انتخاب کنید",
  resetBody: "اگر این آدرس رمز کاتا داشته باشد، یک کود ۶ رقمی به آن فرستاده‌ایم:",
  identifier: "ایمیل یا نام کاربری",
  email: "ایمیل",
  password: "رمز",
  newPassword: "رمز نو کاتا",
  code: "کود ۶ رقمی",
  signIn: "ورود",
  createAccount: "ساخت حساب",
  sendCode: "فرستادن کود",
  verifyAndSignIn: "تأیید و ورود",
  resetAndSignIn: "ذخیره و ورود",
  forgotPassword: "رمز را فراموش کرده‌اید؟",
  noAccount: "ساخت حساب",
  haveAccount: "حساب دارید؟ وارد شوید",
  providers: "بازگشت به گوگل و اپل",
  back: "بازگشت",
  changeEmail: "تغییر ایمیل",
  resend: "فرستادن کود نو",
  resendIn: "فرستادن کود نو پس از {seconds} ثانیه",
  wait: "لطفاً منتظر بمانید…",
  passwordHint: "دست‌کم ۸ حرف، عدد یا نشانه بنویسید.",
  passwordUnique: "این رمز را فقط برای کاتا استفاده کنید.",
  passwordDigits: "یک کلمه اضافه کنید یا دست‌کم ۱۲ رقم بنویسید.",
  passwordLong: "بیشتر از ۱۲۸ نویسه ننویسید.",
  passwordSpaces: "فاصله‌های اول و آخر رمز را بردارید.",
  passwordPattern: "از تکرار یک حرف یا ترتیب‌های ساده مانند ۱۲۳۴۵۶ خودداری کنید.",
  passwordCommon: "این رمز بسیار رایج است. چند کلمۀ بی‌ربط به هم را امتحان کنید.",
  passwordPersonal: "ایمیل، نام کاربری و شمارۀ تلفون‌تان را در رمز ننویسید.",
  codeHint:
    "کود پس از ۱۵ دقیقه منقضی می‌شود. اگر پس از یک دقیقه چیزی نرسید، پوشۀ اسپم را بررسی کنید.",
  required: "خانه‌های ضروری را پُر کنید.",
  codeRequired: "کود ۶ رقمی داخل ایمیل را بنویسید.",
  invalidCredentials:
    "ایمیل، نام کاربری یا رمز درست نیست. اگر با گوگل یا اپل حساب ساخته‌اید، از همان گزینۀ ورود استفاده کنید.",
  invalidEmail: "یک آدرس ایمیل درست، مانند name@example.com، بنویسید.",
  relayEmail: "آدرس پنهان اپل را نمی‌توان اینجا استفاده کرد. ایمیل خودتان را بنویسید.",
  disposableEmail: "آدرس‌های ایمیل موقت پذیرفته نمی‌شوند. آدرسی را بنویسید که نگه می‌دارید.",
  invalidCode: "کود درست نیست یا منقضی شده است. آخرین ایمیل را بررسی کنید یا کود نو بفرستید.",
  weakPassword: "با چند کلمۀ بی‌ربط به هم، رمز طولانی‌تری بسازید.",
  accountExists: "این ایمیل از قبل حساب کاتا دارد. وارد شوید.",
  emailUnavailable:
    "فعلاً فرستادن کود ایمیل ممکن نیست. از گوگل یا اپل استفاده کنید یا بعداً دوباره کوشش کنید.",
  rateLimit: "کوشش‌ها زیاد شده است. کمی منتظر بمانید و دوباره کوشش کنید.",
  network: "اتصال به کاتا ممکن نشد. انترنت را بررسی کنید و دوباره کوشش کنید.",
  unavailable: "ورود فعلاً ممکن نیست. دوباره کوشش کنید.",
  accountDisabled: "این حساب در دسترس نیست. با پشتیبانی کاتا تماس بگیرید.",
  codeResent: "کود نو در راه است.",
  showPassword: "نمایش رمز",
  hidePassword: "پنهان‌کردن رمز",
};

const ps: EmailAuthCopy = {
  resetSessions: "د رمز په بدلولو سره ستاسو نورې ناستې وځي.",
  tryAgainIn: "له {seconds} ثانیو وروسته بیا هڅه وکړئ.",
  signInTitle: "د برېښنالیک له لارې ننوتل",
  signInBody: "د کاټې د خپل حساب برېښنالیک یا کارن نوم او پټنوم ولیکئ.",
  signupTitle: "د کاټې حساب جوړ کړئ",
  signupBody: "د پتې د تایید لپاره به شپږ رقمي کوډ درولېږو.",
  codeTitle: "خپل برېښنالیک وګورئ",
  codeBody: "دې پتې ته لېږل شوی کوډ ولیکئ:",
  signupCodeHelp: "که دا پته له مخکې د کاټې حساب ولري، برېښنالیک به درته ووایي چې څنګه ننوځئ.",
  forgotTitle: "خپل پټنوم بیا وټاکئ",
  forgotBody: "هغه برېښنالیک ولیکئ چې پرې ننوځئ. که د کاټې پټنوم ولري، د بیا ټاکلو کوډ به ورولېږو.",
  resetTitle: "نوی پټنوم وټاکئ",
  resetBody: "که دا پته د کاټې پټنوم ولري، شپږ رقمي کوډ مو دې پتې ته لېږلی:",
  identifier: "برېښنالیک یا کارن نوم",
  email: "برېښنالیک",
  password: "پټنوم",
  newPassword: "د کاټې نوی پټنوم",
  code: "شپږ رقمي کوډ",
  signIn: "ننوتل",
  createAccount: "حساب جوړ کړئ",
  sendCode: "کوډ ولېږئ",
  verifyAndSignIn: "تایید او ننوتل",
  resetAndSignIn: "ساتل او ننوتل",
  forgotPassword: "پټنوم مو هېر شوی؟",
  noAccount: "حساب جوړ کړئ",
  haveAccount: "حساب لرئ؟ ننوځئ",
  providers: "بېرته ګوګل او اپل ته",
  back: "بېرته",
  changeEmail: "برېښنالیک بدل کړئ",
  resend: "نوی کوډ ولېږئ",
  resendIn: "له {seconds} ثانیو وروسته نوی کوډ ولېږئ",
  wait: "لږ انتظار وکړئ…",
  passwordHint: "لږ تر لږه ۸ توري، شمېرې یا نښې ولیکئ.",
  passwordUnique: "دا پټنوم یوازې د کاټې لپاره وکاروئ.",
  passwordDigits: "یوه کلمه ورزیاته کړئ یا لږ تر لږه ۱۲ شمېرې ولیکئ.",
  passwordLong: "له ۱۲۸ تورو څخه ډېر مه لیکئ.",
  passwordSpaces: "د پټنوم په پیل او پای کې تشې لرې کړئ.",
  passwordPattern: "تکراري توري او د ۱۲۳۴۵۶ په څېر پرله‌پسې شمېرې مه کاروئ.",
  passwordCommon: "دا پټنوم ډېر عام دی. څو بې‌اړیکې کلمې وکاروئ.",
  passwordPersonal: "خپل برېښنالیک، کارن نوم او د ټیلیفون شمېره په پټنوم کې مه لیکئ.",
  codeHint:
    "کوډ له ۱۵ دقیقو وروسته پای ته رسېږي. که له یوې دقیقې وروسته څه در ونه رسېدل، سپم پوښۍ وګورئ.",
  required: "اړینې خانې ډکې کړئ.",
  codeRequired: "په برېښنالیک کې راغلی شپږ رقمي کوډ ولیکئ.",
  invalidCredentials:
    "برېښنالیک، کارن نوم یا پټنوم سم نه دی. که مو د ګوګل یا اپل له لارې حساب جوړ کړی وي، د ننوتلو هماغه لاره وکاروئ.",
  invalidEmail: "سم برېښنالیک ولیکئ، لکه name@example.com.",
  relayEmail: "د اپل پټه برېښنالیک پته دلته نه شي کارېدلی. خپل برېښنالیک ولیکئ.",
  disposableEmail: "لنډمهاله برېښنالیک پتې نه شي کارېدلی. داسې پته ولیکئ چې تل یې کاروئ.",
  invalidCode: "کوډ سم نه دی یا یې وخت پای ته رسېدلی. وروستی برېښنالیک وګورئ یا نوی کوډ ولېږئ.",
  weakPassword: "په څو بې‌اړیکې کلمو اوږد پټنوم جوړ کړئ.",
  accountExists: "دا برېښنالیک له مخکې د کاټې حساب لري. ننوځئ.",
  emailUnavailable:
    "اوس د برېښنالیک کوډ نه شي لېږل کېدای. ګوګل یا اپل وکاروئ، یا وروسته بیا هڅه وکړئ.",
  rateLimit: "هڅې ډېرې شوې. لږ انتظار وکړئ او بیا هڅه وکړئ.",
  network: "له کاټې سره اړیکه ټینګه نه شوه. انټرنېټ وګورئ او بیا هڅه وکړئ.",
  unavailable: "ننوتل اوس ممکن نه دي. بیا هڅه وکړئ.",
  accountDisabled: "دا حساب د لاسرسي وړ نه دی. د کاټې له ملاتړ سره اړیکه ونیسئ.",
  codeResent: "نوی کوډ په لاره دی.",
  showPassword: "پټنوم وښایئ",
  hidePassword: "پټنوم پټ کړئ",
};

export const emailAuthCopy: Record<Lang, EmailAuthCopy> = { en, fa, ps };

/** Why an address can't be used. */
export function emailMessage(c: EmailAuthCopy, reason?: string) {
  if (reason === "relay") return c.relayEmail;
  return reason === "disposable" ? c.disposableEmail : c.invalidEmail;
}

// Give a single fix. Never display an unrecognized reason from the server.
export function passwordMessage(c: EmailAuthCopy, reason?: string) {
  switch (reason) {
    case "too_short":
      return c.passwordHint;
    case "digits":
      return c.passwordDigits;
    case "too_long":
      return c.passwordLong;
    case "whitespace":
      return c.passwordSpaces;
    case "pattern":
      return c.passwordPattern;
    case "common":
      return c.passwordCommon;
    case "personal":
      return c.passwordPersonal;
    default:
      return c.weakPassword;
  }
}
