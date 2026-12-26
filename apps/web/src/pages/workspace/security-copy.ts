import type { Lang } from "../../lib/i18n";
import { WebApiError } from "../../lib/web-auth";
import { isUnanswered } from "../../lib/web-security";
import { emailAuthCopy, emailMessage, passwordMessage } from "./email-auth-copy";
import { codeError, secondStepCopy } from "./second-step-copy";

// The account's Security page. What the sign-in page also says is in
// second-step-copy.ts.
const en = {
  ...secondStepCopy.en,

  loading: "Loading your sign-in settings…",
  failed: "We couldn’t load your sign-in settings. Check your connection and try again.",
  offline: "Reconnect to see your sign-in settings.",
  retry: "Try again",

  methods: "Sign-in methods",
  methodsHelp: "Connect Google and Apple, and each of them opens this same account.",
  connect: "Connect",
  connected: "Connected",
  notConnected: "Not connected",
  connecting: "Connecting…",
  disconnect: "Disconnect",
  inUseHere: "You signed in with it here. To disconnect it, sign in another way first.",
  connectGoogle: "Connect Google",
  connectGoogleBody: "Choose the Google account that should open this Kaata account too.",
  googleLoading: "Loading Google…",
  googleFailed: "Google couldn’t be loaded. Check your connection and try again.",
  isConnected: "{provider} is connected",
  isDisconnected: "{provider} is disconnected",
  askDisconnect: "Disconnect {provider}?",
  askDisconnectBody:
    "You can’t sign in with this {provider} account any more. Phones and browsers that signed in with it are signed out.",
  askDisconnectSameEmail:
    "Phones and browsers that signed in with it are signed out. But {email} is also the address of another way to sign in here, so whoever uses this {provider} account can still get in. To keep someone out, change the password of that {provider} account.",
  identityInUse:
    "This {provider} account already opens another Kaata account. Sign in with it to see what’s in there. If you want both to be one account, write to us on WhatsApp.",
  providerConnected: "Another {provider} account is connected. Disconnect it first.",
  notConfirmed: "{provider} didn’t confirm it. Try again.",
  appleStorage: "Allow this site to use browser storage, then try again.",

  password: "Password",
  passwordHelp: "You can sign in with {email} and your password.",
  passwordHelpUsername: "You can sign in with {email} or your username, and your password.",
  noPassword:
    "Set a password to sign in with your email or username too, for example on a phone without Google.",
  setPassword: "Set a password",
  changePassword: "Change password",
  removePassword: "Remove password",
  removeHow: "To remove the password, sign in with Google or Apple first.",
  mailTo: "We’ll first send a six-digit code to {email}.",
  emailHelp: "You’ll sign in with this address, so use one you can open.",
  codeSent: "Enter the code we sent to {email}.",
  currentPassword: "Current password",
  newPassword: "New password",
  savePassword: "Save password",
  passwordSaved: "Password saved",
  passwordChanged: "Password changed",
  passwordRemoved: "Password removed",
  signsOutOthers: "Your other phones and browsers are signed out.",
  askRemovePassword: "Remove your password?",
  askRemovePasswordBody:
    "From now on you sign in with Google or Apple only. Phones and browsers that signed in with the password are signed out.",
  wrongPassword: "That isn’t your current password.",
  forgotPassword:
    "If you forgot it, sign out and choose “Forgot password?”. We’ll send a code to {email}, so first make sure you can open that mailbox.",
  unsurePassword:
    "We couldn’t tell whether that worked. Press the button again without changing anything.",
  emailInUse: "That address belongs to another Kaata account. Use another one.",

  twoStep: "Two-step verification",
  on: "On",
  twoStepOff:
    "Signing in then also takes a code from an app on your phone. Someone who knows your password still can’t get in.",
  twoStepPhone:
    "Kaata 3.1.1 and older can’t ask for this code on a phone. Stay signed in there until you have a newer version.",
  twoStepOn: "Signing in also takes a code from your authenticator app.",
  twoStepOnPhone:
    "Kaata 3.1.1 and older can’t sign in on a phone while this is on. If your phone was signed out, turn this off, sign in there, then turn it on again.",
  phoneStaysOut:
    "A phone with Kaata 3.1.1 or older can’t sign in again while two-step verification is on.",
  newPhone: "New phone? Turn this off and on again to add Kaata to the app there.",
  codesLeft: "{n} recovery codes left",
  oneCodeLeft: "1 recovery code left",
  noCodesLeft:
    "No recovery codes left. Make new ones before you sign out, in case you lose your phone.",
  turnOn: "Turn on",
  turnOff: "Turn off",
  setUp: "Turn on two-step verification",
  installApp: "Install an authenticator app on your phone, for example Google Authenticator.",
  scan: "Scan this QR code with it.",
  openApp: "Add Kaata to it.",
  openAppLink: "Open the authenticator app",
  typeKey: "Or type this key in the app:",
  firstCode: "Enter the six-digit code that the app shows.",
  saveCodes: "Save your recovery codes",
  saveCodesBody:
    "If you lose your phone, each of these codes signs you in once. Write them on paper, or keep them somewhere other than your phone. We can’t show them again.",
  codesHeld: "Save your codes first. Go back again to close this.",
  codesFile: "Kaata recovery codes",
  codesFileHelp: "Sign in at kaata.af, then choose “Use a recovery code”. Each code works once.",
  download: "Download",
  done: "I’ve saved them",
  turnedOn: "Two-step verification is on",
  turnedOff: "Two-step verification is off",
  newCodes: "New recovery codes",
  askNewCodes: "Make new recovery codes?",
  askNewCodesBody: "Your old codes stop working.",
  makeCodes: "Make new codes",
  unsureCodes:
    "We couldn’t tell whether that worked. Your old codes may no longer work, so make new ones before you close this.",
  unsureEnable:
    "Two-step verification may already be on. Click Turn on again before leaving so you can save your recovery codes.",
  askTurnOff: "Turn off two-step verification?",
  askTurnOffBody: "Signing in no longer asks for a code, and your recovery codes stop working.",
  setupOver: "This took too long. Close it and start again.",

  confirm: "Confirm it’s you",
  confirmPassword: "Enter your password to make this change.",
  confirmEmail: "We’ll send a six-digit code to {email}.",
  confirmAuthenticator: "Two-step verification is on, so this change needs a code.",
  confirmNow: "Confirm",
  usePassword: "Use my password instead",
  useEmail: "Email me a code instead",
  signInAgain: "Sign out, sign in again, and make this change within the first 10 minutes.",
  signOut: "Sign out",

  outdated: "This page was out of date and has been updated. Try again if you still need to.",
  unsure: "We couldn’t tell whether that worked. Check your connection and try again.",
};
type Copy = typeof en;

export const securityCopy: Record<Lang, Copy> = {
  en,
  fa: {
    ...secondStepCopy.fa,

    loading: "تنظیمات ورود باز می‌شود…",
    failed: "تنظیمات ورود باز نشد. اتصال انترنت را بررسی کرده و دوباره کوشش کنید.",
    offline: "برای دیدن تنظیمات ورود دوباره به انترنت وصل شوید.",
    retry: "کوشش دوباره",

    methods: "روش‌های ورود",
    methodsHelp: "گوگل و اپل را وصل کنید تا با هر کدام وارد همین حساب شوید.",
    connect: "وصل کردن",
    connected: "وصل است",
    notConnected: "وصل نیست",
    connecting: "وصل می‌شود…",
    disconnect: "جدا کردن",
    inUseHere: "اینجا با همین وارد شده‌اید. برای جدا کردن آن، اول با روش دیگری وارد شوید.",
    connectGoogle: "وصل کردن گوگل",
    connectGoogleBody: "حساب گوگلی را انتخاب کنید که می‌خواهید با آن هم وارد همین حساب کاتا شوید.",
    googleLoading: "گوگل باز می‌شود…",
    googleFailed: "گوگل باز نشد. اتصال انترنت را بررسی کرده و دوباره کوشش کنید.",
    isConnected: "{provider} وصل شد",
    isDisconnected: "{provider} جدا شد",
    askDisconnect: "{provider} جدا شود؟",
    askDisconnectBody:
      "دیگر با این حساب {provider} وارد شده نمی‌توانید. تلفون‌ها و مرورگرهایی که با آن وارد شده‌اند از حساب خارج می‌شوند.",
    askDisconnectSameEmail:
      "تلفون‌ها و مرورگرهایی که با آن وارد شده‌اند از حساب خارج می‌شوند. اما {email} آدرس یک روش دیگر ورود این حساب هم است، پس هر کسی که آن حساب {provider} را دارد باز هم وارد شده می‌تواند. اگر می‌خواهید کسی وارد نشود، رمز همان حساب {provider} را تغییر دهید.",
    identityInUse:
      "این حساب {provider} از قبل به یک حساب دیگر کاتا وصل است. با آن وارد شوید تا ببینید در آن چیست. اگر می‌خواهید هر دو یک حساب شود، در واتساپ به ما بنویسید.",
    providerConnected: "یک حساب {provider} دیگر وصل است. اول آن را جدا کنید.",
    notConfirmed: "{provider} آن را تأیید نکرد. دوباره کوشش کنید.",
    appleStorage: "به این سایت اجازهٔ ذخیره‌سازی در مرورگر بدهید و دوباره کوشش کنید.",

    password: "رمز",
    passwordHelp: "با {email} و رمزتان وارد شده می‌توانید.",
    passwordHelpUsername: "با {email} یا نام کاربری‌تان و رمز وارد شده می‌توانید.",
    noPassword:
      "رمز بگذارید تا با ایمیل یا نام کاربری هم وارد شوید، مثلاً در تلفونی که گوگل ندارد.",
    setPassword: "گذاشتن رمز",
    changePassword: "تغییر رمز",
    removePassword: "حذف رمز",
    removeHow: "برای حذف رمز، اول با گوگل یا اپل وارد شوید.",
    mailTo: "اول یک کود ۶ رقمی به {email} می‌فرستیم.",
    emailHelp: "با همین آدرس وارد می‌شوید، پس ایمیلی بنویسید که باز کرده می‌توانید.",
    codeSent: "کودی را که به {email} فرستادیم بنویسید.",
    currentPassword: "رمز فعلی",
    newPassword: "رمز نو",
    savePassword: "ذخیرهٔ رمز",
    passwordSaved: "رمز ذخیره شد",
    passwordChanged: "رمز تغییر کرد",
    passwordRemoved: "رمز حذف شد",
    signsOutOthers: "تلفون‌ها و مرورگرهای دیگرتان از حساب خارج می‌شوند.",
    askRemovePassword: "رمزتان حذف شود؟",
    askRemovePasswordBody:
      "از این پس فقط با گوگل یا اپل وارد می‌شوید. تلفون‌ها و مرورگرهایی که با رمز وارد شده‌اند از حساب خارج می‌شوند.",
    wrongPassword: "این رمز فعلی شما نیست.",
    forgotPassword:
      "اگر آن را فراموش کرده‌اید، از حساب خارج شوید و «رمز را فراموش کرده‌اید؟» را انتخاب کنید. کود به {email} می‌آید، پس اول مطمئن شوید که آن ایمیل را باز کرده می‌توانید.",
    unsurePassword:
      "معلوم نشد که رمز ذخیره شد یا نه. بدون آنکه چیزی را تغییر دهید، دکمه را دوباره بزنید.",
    emailInUse: "یک حساب دیگر کاتا این ایمیل را دارد. آدرس دیگری بنویسید.",

    twoStep: "تأیید دو مرحله‌ای",
    on: "روشن",
    twoStepOff:
      "با آن، برای ورود یک کود از اپی در تلفون شما هم لازم است. اگر کسی رمزتان را بداند، باز هم وارد شده نمی‌تواند.",
    twoStepPhone:
      "اپ کاتا در تلفون تا نسخهٔ ۳.۱.۱ این کود را پرسیده نمی‌تواند. تا نسخهٔ نوتری نصب نکرده‌اید، در تلفون از حساب خارج نشوید.",
    twoStepOn: "برای ورود، یک کود از اپ تأیید هویت هم لازم است.",
    twoStepOnPhone:
      "تا وقتی این روشن است، با کاتا ۳.۱.۱ یا نسخهٔ قدیمی‌تر در تلفون وارد شده نمی‌توانید. اگر تلفون‌تان از حساب خارج شده است، این را خاموش کنید، در تلفون وارد شوید و بعد دوباره روشن کنید.",
    phoneStaysOut:
      "تلفونی که کاتا ۳.۱.۱ یا نسخهٔ قدیمی‌تر دارد، تا وقتی تأیید دو مرحله‌ای روشن است دوباره وارد شده نمی‌تواند.",
    newPhone:
      "تلفون نو گرفته‌اید؟ این را خاموش و دوباره روشن کنید تا کاتا را به اپ همان تلفون اضافه کنید.",
    codesLeft: "{n} کود بازیابی باقی مانده است",
    oneCodeLeft: "۱ کود بازیابی باقی مانده است",
    noCodesLeft:
      "هیچ کود بازیابی باقی نمانده است. پیش از آنکه از حساب خارج شوید، کودهای نو بسازید تا اگر تلفون‌تان گم شد، وارد شده بتوانید.",
    turnOn: "روشن کردن",
    turnOff: "خاموش کردن",
    setUp: "روشن کردن تأیید دو مرحله‌ای",
    installApp: "در تلفون‌تان یک اپ تأیید هویت، مانند Google Authenticator، نصب کنید.",
    scan: "با آن اپ این کود QR را اسکن کنید.",
    openApp: "کاتا را به آن اضافه کنید.",
    openAppLink: "باز کردن اپ تأیید هویت",
    typeKey: "یا این کلید را در اپ بنویسید:",
    firstCode: "کود ۶ رقمی را که اپ نشان می‌دهد بنویسید.",
    saveCodes: "کودهای بازیابی را نگه دارید",
    saveCodesBody:
      "اگر تلفون‌تان گم شود، با هر کدام از این کودها یک بار وارد شده می‌توانید. آن‌ها را روی کاغذ بنویسید یا جایی غیر از تلفون‌تان نگه دارید. دوباره نشان داده نمی‌شوند.",
    codesHeld: "اول کودهای‌تان را نگه دارید. برای بستن، دوباره برگردید.",
    codesFile: "کودهای بازیابی کاتا",
    codesFileHelp:
      "در kaata.af وارد شوید و «کود بازیابی می‌نویسم» را انتخاب کنید. هر کود فقط یک بار کار می‌کند.",
    download: "دانلود",
    done: "نگه داشتم",
    turnedOn: "تأیید دو مرحله‌ای روشن شد",
    turnedOff: "تأیید دو مرحله‌ای خاموش شد",
    newCodes: "کودهای بازیابی نو",
    askNewCodes: "کودهای بازیابی نو ساخته شود؟",
    askNewCodesBody: "کودهای قبلی دیگر کار نمی‌کند.",
    makeCodes: "ساختن کودهای نو",
    unsureCodes:
      "معلوم نشد که کودهای نو ساخته شد یا نه. شاید کودهای قبلی دیگر کار نکند، پس پیش از بستن، کودهای نو بسازید.",
    unsureEnable:
      "شاید تأیید دو مرحله‌ای روشن شده باشد. پیش از رفتن، دوباره «روشن کردن» را بزنید تا کودهای بازیابی را نگه دارید.",
    askTurnOff: "تأیید دو مرحله‌ای خاموش شود؟",
    askTurnOffBody: "برای ورود دیگر کود لازم نیست و کودهای بازیابی هم کار نمی‌کند.",
    setupOver: "وقت این کار تمام شد. آن را ببندید و از نو شروع کنید.",

    confirm: "تأیید کنید که خودتان هستید",
    confirmPassword: "برای این تغییر رمزتان را بنویسید.",
    confirmEmail: "یک کود ۶ رقمی به {email} می‌فرستیم.",
    confirmAuthenticator: "تأیید دو مرحله‌ای روشن است، پس برای این تغییر یک کود لازم است.",
    confirmNow: "تأیید",
    usePassword: "با رمز تأیید می‌کنم",
    useEmail: "کود را به ایمیلم بفرستید",
    signInAgain: "از حساب خارج شوید، دوباره وارد شوید و این تغییر را در ۱۰ دقیقهٔ اول انجام دهید.",
    signOut: "خروج",

    outdated: "این صفحه کهنه بود و حالا تازه شد. اگر هنوز لازم است، دوباره کوشش کنید.",
    unsure: "معلوم نشد که این کار انجام شد یا نه. اتصال انترنت را بررسی کرده و دوباره کوشش کنید.",
  },
  ps: {
    ...secondStepCopy.ps,

    loading: "د ننوتلو امستنې پرانیستل کېږي…",
    failed: "د ننوتلو امستنې پرانیستل نه شوې. انټرنېټ وګورئ او بیا هڅه وکړئ.",
    offline: "د ننوتلو د امستنو د لیدلو لپاره بیا انټرنېټ سره وصل شئ.",
    retry: "بیا هڅه وکړئ",

    methods: "د ننوتلو لارې",
    methodsHelp: "ګوګل او اپل ونښلوئ، څو په هر یوه همدې حساب ته ننوځئ.",
    connect: "نښلول",
    connected: "نښلول شوی",
    notConnected: "نه دی نښلول شوی",
    connecting: "نښلول کېږي…",
    disconnect: "بېلول",
    inUseHere: "دلته په همدې ننوتلي یاست. د بېلولو لپاره یې لومړی په بله لار ننوځئ.",
    connectGoogle: "ګوګل ونښلوئ",
    connectGoogleBody: "د ګوګل هغه حساب وټاکئ چې غواړئ پرې هم د کاټې همدې حساب ته ننوځئ.",
    googleLoading: "ګوګل پرانیستل کېږي…",
    googleFailed: "ګوګل پرانیستل نه شو. انټرنېټ وګورئ او بیا هڅه وکړئ.",
    isConnected: "{provider} ونښلول شو",
    isDisconnected: "{provider} بېل شو",
    askDisconnect: "{provider} بېل کړئ؟",
    askDisconnectBody:
      "د {provider} په دې حساب به نور ننوتلی نه شئ. کوم موبایلونه او براوزرونه چې پرې ننوتلي دي، له حسابه وځي.",
    askDisconnectSameEmail:
      "کوم موبایلونه او براوزرونه چې پرې ننوتلي دي، له حسابه وځي. خو {email} د دې حساب د ننوتلو د بلې لارې پته هم ده، نو څوک چې د {provider} هغه حساب لري، بیا هم ننوتلی شي. که غواړئ چې څوک ننوتلی نه شي، د {provider} د هماغه حساب پټنوم بدل کړئ.",
    identityInUse:
      "د {provider} دا حساب له مخکې د کاټې بل حساب پرانیزي. پرې ننوځئ چې وګورئ څه پکې دي. که غواړئ دواړه یو حساب شي، په واټساپ کې راته ولیکئ.",
    providerConnected: "د {provider} بل حساب نښلول شوی دی. لومړی هغه بېل کړئ.",
    notConfirmed: "{provider} دا تایید نه کړه. بیا هڅه وکړئ.",
    appleStorage: "دې سایټ ته په براوزر کې د ساتلو اجازه ورکړئ او بیا هڅه وکړئ.",

    password: "پټنوم",
    passwordHelp: "په {email} او خپل پټنوم ننوتلی شئ.",
    passwordHelpUsername: "په {email} یا خپل کارن‌نوم او پټنوم ننوتلی شئ.",
    noPassword:
      "پټنوم وټاکئ، څو په برېښنالیک یا کارن‌نوم هم ننوتلی شئ، لکه په داسې موبایل کې چې ګوګل نه لري.",
    setPassword: "پټنوم وټاکئ",
    changePassword: "پټنوم بدل کړئ",
    removePassword: "پټنوم لرې کړئ",
    removeHow: "د پټنوم د لرې کولو لپاره لومړی په ګوګل یا اپل ننوځئ.",
    mailTo: "لومړی به {email} ته یو شپږ رقمي کوډ ولېږو.",
    emailHelp: "په همدې پته به ننوځئ، نو داسې برېښنالیک ولیکئ چې پرانیستلی یې شئ.",
    codeSent: "هغه کوډ ولیکئ چې {email} ته مو لېږلی.",
    currentPassword: "اوسنی پټنوم",
    newPassword: "نوی پټنوم",
    savePassword: "پټنوم خوندي کړئ",
    passwordSaved: "پټنوم خوندي شو",
    passwordChanged: "پټنوم بدل شو",
    passwordRemoved: "پټنوم لرې شو",
    signsOutOthers: "ستاسو نور موبایلونه او براوزرونه له حسابه وځي.",
    askRemovePassword: "خپل پټنوم لرې کړئ؟",
    askRemovePasswordBody:
      "له دې وروسته یوازې په ګوګل یا اپل ننوځئ. کوم موبایلونه او براوزرونه چې په پټنوم ننوتلي دي، له حسابه وځي.",
    wrongPassword: "دا ستاسو اوسنی پټنوم نه دی.",
    forgotPassword:
      "که مو هېر شوی وي، له حسابه ووځئ او «پټنوم مو هېر شوی؟» وټاکئ. کوډ {email} ته درځي، نو لومړی ډاډه شئ چې هغه برېښنالیک پرانیستلی شئ.",
    unsurePassword: "معلومه نه شوه چې پټنوم خوندي شو که نه. بې له دې چې څه بدل کړئ، تڼۍ بیا ووهئ.",
    emailInUse: "دا پته د کاټې د بل حساب ده. بله پته ولیکئ.",

    twoStep: "دوه پړاویز تایید",
    on: "چالان",
    twoStepOff:
      "له دې سره د ننوتلو لپاره ستاسو د موبایل له یوه اپ څخه کوډ هم پکار دی. که څوک مو پټنوم هم زده کړي، بیا هم ننوتلی نه شي.",
    twoStepPhone:
      "د کاټې د موبایل اپ تر ۳.۱.۱ نسخې پورې دا کوډ نه شي پوښتلی. تر څو چې نوې نسخه نصب نه کړئ، په موبایل کې له حسابه مه وځئ.",
    twoStepOn: "د ننوتلو لپاره د هویت د تایید له اپ څخه کوډ هم پکار دی.",
    twoStepOnPhone:
      "تر څو چې دا چالان وي، د کاټې د موبایل اپ تر ۳.۱.۱ نسخې پورې حساب ته نه شي ننوتلی. که موبایل مو له حسابه وتلی وي، دا بند کړئ، په موبایل کې ننوځئ او بیا یې چالان کړئ.",
    phoneStaysOut:
      "په کوم موبایل کې چې کاټه ۳.۱.۱ یا زړه نسخه وي، تر څو چې دوه پړاویز تایید چالان وي، بیا حساب ته نه شي ننوتلی.",
    newPhone:
      "نوی موبایل مو اخیستی؟ دا بند او بیا چالان کړئ، څو کاټه د هماغه موبایل اپ ته ورزیاته کړئ.",
    codesLeft: "د بیا رغونې {n} کوډونه پاتې دي",
    oneCodeLeft: "د بیا رغونې ۱ کوډ پاتې دی",
    noCodesLeft:
      "د بیا رغونې هېڅ کوډ نه دی پاتې. له حسابه تر وتلو مخکې نوي کوډونه جوړ کړئ، څو که موبایل مو ورک شي ننوتلی شئ.",
    turnOn: "چالان کړئ",
    turnOff: "بند کړئ",
    setUp: "دوه پړاویز تایید چالان کړئ",
    installApp: "په خپل موبایل کې د هویت د تایید یو اپ نصب کړئ، لکه Google Authenticator.",
    scan: "په هغه اپ دا QR کوډ سکین کړئ.",
    openApp: "کاټه ورزیاته کړئ.",
    openAppLink: "د هویت د تایید اپ پرانیزئ",
    typeKey: "یا دا کیلي په اپ کې ولیکئ:",
    firstCode: "هغه شپږ رقمي کوډ ولیکئ چې اپ یې ښیي.",
    saveCodes: "د بیا رغونې کوډونه وساتئ",
    saveCodesBody:
      "که موبایل مو ورک شي، له دې کوډونو په هر یوه یو ځل ننوتلی شئ. پر کاغذ یې ولیکئ، یا یې له خپل موبایل پرته بل ځای وساتئ. بیا نه ښودل کېږي.",
    codesHeld: "لومړی خپل کوډونه وساتئ. د تړلو لپاره یو ځل بیا شاته لاړ شئ.",
    codesFile: "د کاټې د بیا رغونې کوډونه",
    codesFileHelp:
      "په kaata.af کې ننوځئ او «د بیا رغونې کوډ لیکم» وټاکئ. هر کوډ یوازې یو ځل کار کوي.",
    download: "ډاونلوډ",
    done: "ومې ساتل",
    turnedOn: "دوه پړاویز تایید چالان شو",
    turnedOff: "دوه پړاویز تایید بند شو",
    newCodes: "د بیا رغونې نوي کوډونه",
    askNewCodes: "د بیا رغونې نوي کوډونه جوړ کړئ؟",
    askNewCodesBody: "پخواني کوډونه مو نور کار نه کوي.",
    makeCodes: "نوي کوډونه جوړ کړئ",
    unsureCodes:
      "معلومه نه شوه چې نوي کوډونه جوړ شول که نه. ښايي پخواني کوډونه نور کار ونه کړي، نو تر تړلو مخکې نوي کوډونه جوړ کړئ.",
    unsureEnable:
      "ښايي دوه پړاویز تایید چالان شوی وي. تر وتلو مخکې بیا «چالان کړئ» ووهئ چې د بیا رغونې کوډونه وساتئ.",
    askTurnOff: "دوه پړاویز تایید بند کړئ؟",
    askTurnOffBody: "د ننوتلو لپاره به نور کوډ نه پوښتل کېږي او د بیا رغونې کوډونه هم کار نه کوي.",
    setupOver: "د دې کار وخت پای ته ورسېد. ویې تړئ او له سره یې پیل کړئ.",

    confirm: "تایید کړئ چې دا تاسو یاست",
    confirmPassword: "د دې بدلون لپاره خپل پټنوم ولیکئ.",
    confirmEmail: "{email} ته به یو شپږ رقمي کوډ ولېږو.",
    confirmAuthenticator: "دوه پړاویز تایید چالان دی، نو د دې بدلون لپاره کوډ پکار دی.",
    confirmNow: "تایید",
    usePassword: "په پټنوم یې تاییدوم",
    useEmail: "کوډ مې برېښنالیک ته ولېږئ",
    signInAgain: "له حسابه ووځئ، بیا ننوځئ او دا بدلون په لومړیو ۱۰ دقیقو کې وکړئ.",
    signOut: "وتل",

    outdated: "دا پاڼه زړه وه او اوس تازه شوه. که لا هم پکار وي، بیا هڅه وکړئ.",
    unsure: "معلومه نه شوه چې دا کار وشو که نه. انټرنېټ وګورئ او بیا هڅه وکړئ.",
  },
};

/** Its owner closed the question whether it is them. Nothing went wrong. */
export class NotConfirmed extends Error {}

/** What to tell someone whose change did not go through. */
export function securityError(cause: unknown, lang: Lang, provider = ""): string {
  const c = securityCopy[lang];
  const mail = emailAuthCopy[lang];
  if (cause instanceof NotConfirmed) return "";
  if (!(cause instanceof WebApiError)) return c.didNotWork;
  if (isUnanswered(cause)) return c.unsure;
  const named = (text: string) => text.replaceAll("{provider}", provider);
  switch (cause.code) {
    case "identity_in_use":
      return named(c.identityInUse);
    case "provider_connected":
      return named(c.providerConnected);
    case "invalid_token":
      return named(c.notConfirmed);
    case "session_method":
      return c.inUseHere;
    case "provider_session_required":
      return c.removeHow;
    case "wrong_password":
      return c.wrongPassword;
    case "weak_password":
      return passwordMessage(mail, cause.reason);
    case "invalid_email":
      return emailMessage(mail, cause.reason);
    case "email_in_use":
      return c.emailInUse;
    case "apple_storage_unavailable":
      return c.appleStorage;
    default:
      return cause.status === 409 ? c.outdated : codeError(cause, lang);
  }
}
