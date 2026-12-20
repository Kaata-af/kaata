const palette = {
  white: "#FFFFFF",
  ink: "#171717",
  muted: "#494E4C",
};

const panels = [
  {
    slug: "home",
    label: "حساب و کتاب، ساده‌تر",
    head: "حساب‌ها در یک نگاه",
    description: "طلب و بدهی را برای هر ارز جدا ببینید.",
    scene: "screenHome",
  },
  {
    slug: "person-detail",
    label: "حساب هر مشتری",
    head: "حساب هر مشتری",
    description: "هر پرداخت را با تاریخ و یادداشتش ببینید.",
    scene: "screenPerson",
  },
  {
    slug: "add-entry",
    label: "ثبت آسان",
    head: "دادید یا گرفتید؟",
    description: "مبلغ را همین‌جا حساب و ثبت کنید.",
    scene: "screenEntry",
  },
  {
    slug: "recurring",
    label: "ثبت‌های تکراری",
    head: "حساب‌های تکراری",
    description: "هر بار، پیش از ثبت در دفتر، آن را بررسی کنید.",
    scene: "screenRecurring",
  },
  {
    slug: "app-lock",
    label: "قفل اختیاری برنامه",
    head: "قفل اختیاری کاتا",
    description: "با اثر انگشت، چهره یا رمز تلفن وارد شوید.",
    scene: "screenLock",
  },
  {
    slug: "reminder",
    label: "یادآوری حساب‌ها",
    head: "یادآوری برای خودتان",
    description: "روز و ساعت پیگیری هر حساب را تعیین کنید.",
    scene: "screenReminder",
  },
];

// Existing App Store slots remain supported. Android tablets use exact 9:16.
const formats = [
  {
    id: "play-phone",
    folder: "screenshots",
    width: 1080,
    height: 1920,
    platform: "android",
    kind: "phone",
    dpWidth: 393,
    dpHeight: 852,
  },
  {
    id: "iphone",
    folder: "iphone-6.1",
    width: 1206,
    height: 2622,
    platform: "ios",
    kind: "phone",
    dpWidth: 393,
    dpHeight: 852,
  },
  {
    id: "iphone-legacy",
    folder: "iphone-6.5",
    width: 1284,
    height: 2778,
    platform: "ios",
    kind: "phone",
    dpWidth: 393,
    dpHeight: 852,
  },
  {
    id: "tablet-7",
    folder: "tablet-screenshots/7-inch",
    width: 1260,
    height: 2240,
    platform: "android",
    kind: "tablet",
    dpWidth: 630,
    dpHeight: 1120,
  },
  {
    id: "tablet-10",
    folder: "tablet-screenshots/10-inch",
    width: 1620,
    height: 2880,
    platform: "android",
    kind: "tablet",
    dpWidth: 810,
    dpHeight: 1440,
  },
  {
    id: "ipad",
    folder: "ipad-13",
    width: 2048,
    height: 2732,
    platform: "ios",
    kind: "tablet",
    dpWidth: 1024,
    dpHeight: 1366,
  },
];

module.exports = { palette, panels, formats };
