package auth

import (
	"fmt"
	"strconv"
	"strings"
	"time"
)

type personCalendarLabels struct {
	Title, Summary, One, Less, More, NoActivity string
	Months, Days, Levels                        []string
}

var personCalendarCopy = map[string]personCalendarLabels{
	"en": {
		Title: "Activity", Summary: "%s active days in the last year", One: "1 active day in the last year",
		Less: "Less", More: "More", NoActivity: "No recorded activity",
		Months: []string{"Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"},
		Days:   []string{"", "Mon", "", "Wed", "", "Fri", ""},
		Levels: []string{"No activity", "Low activity", "Some activity", "Regular activity", "High activity"},
	},
	"fa": {
		Title: "فعالیت", Summary: "%s روز فعال در یک سال گذشته", Less: "کمتر", More: "بیشتر", NoActivity: "فعالیتی ثبت نشده",
		Months: []string{"جنوری", "فبروری", "مارچ", "اپریل", "می", "جون", "جولای", "اگست", "سپتمبر", "اکتوبر", "نومبر", "دسمبر"},
		Days:   []string{"", "دوشنبه", "", "چهارشنبه", "", "جمعه", ""},
		Levels: []string{"بدون فعالیت", "فعالیت کم", "کمی فعالیت", "فعالیت معمول", "فعالیت زیاد"},
	},
	"ps": {
		Title: "فعالیت", Summary: "په تېر کال کې %s فعالې ورځې", Less: "لږ", More: "ډېر", NoActivity: "هېڅ فعالیت نه دی ثبت شوی",
		Months: []string{"جنوري", "فبروري", "مارچ", "اپرېل", "مې", "جون", "جولای", "اګست", "سپټمبر", "اکټوبر", "نومبر", "دسمبر"},
		Days:   []string{"", "دوشنبه", "", "چهارشنبه", "", "جمعه", ""},
		Levels: []string{"فعالیت نشته", "لږ فعالیت", "یو څه فعالیت", "معمولي فعالیت", "ډېر فعالیت"},
	},
}

type personCalendarCell struct {
	Date, Label string
	Level       int
	Last        bool
}

type personCalendarWeek struct {
	Month string
	Cells [7]personCalendarCell
}

type personPageCalendar struct {
	personCalendarLabels
	Weeks     []personCalendarWeek
	LastLabel string
}

var calendarDigits = strings.NewReplacer("0", "۰", "1", "۱", "2", "۲", "3", "۳", "4", "۴", "5", "۵", "6", "۶", "7", "۷", "8", "۸", "9", "۹")

func makePersonPageCalendar(activity *ActivityCalendar, lang string) *personPageCalendar {
	end, err := time.Parse(time.DateOnly, activity.EndDate)
	if err != nil {
		return nil
	}
	labels := personCalendarCopy[lang]
	days := make(map[string]int, len(activity.Days))
	for _, day := range activity.Days {
		days[day.Date] = day.Level
	}
	localDigits := func(n int) string {
		value := strconv.Itoa(n)
		if lang != "en" {
			value = calendarDigits.Replace(value)
		}
		return value
	}
	if len(days) == 0 {
		labels.Summary = labels.NoActivity
	} else if len(days) == 1 && labels.One != "" {
		labels.Summary = labels.One
	} else {
		labels.Summary = fmt.Sprintf(labels.Summary, localDigits(len(days)))
	}
	calendar := &personPageCalendar{personCalendarLabels: labels}
	start := end.AddDate(0, 0, 1-activityCalendarDays)
	for sunday := start.AddDate(0, 0, -int(start.Weekday())); !sunday.After(end); sunday = sunday.AddDate(0, 0, 7) {
		var week personCalendarWeek
		for i := range week.Cells {
			day := sunday.AddDate(0, 0, i)
			if day.Before(start) || day.After(end) {
				continue
			}
			month := labels.Months[day.Month()-1]
			if day.Day() == 1 {
				week.Month = month
			}
			date := day.Format(time.DateOnly)
			level := days[date]
			label := fmt.Sprintf("%s %s %s · %s", localDigits(day.Day()), month, localDigits(day.Year()), labels.Levels[level])
			last := day.Equal(end)
			week.Cells[i] = personCalendarCell{
				Date: date, Level: level, Label: label, Last: last,
			}
			if last {
				calendar.LastLabel = label
			}
		}
		calendar.Weeks = append(calendar.Weeks, week)
	}
	return calendar
}
