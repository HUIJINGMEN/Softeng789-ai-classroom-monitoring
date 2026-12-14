package io.github.huijingmen.softeng789.classroommonitoring.assistant;

import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.temporal.TemporalAdjusters;
import java.util.Optional;
import java.util.regex.Pattern;

/** Interpret an unqualified whole-week mention, without widening more specific queries. */
final class AssistantWeekScope {
    private static final Pattern LAST_WEEK = Pattern.compile(
            "(?<!上)上(?:个\\s*)?(?:周|星期|礼拜)|\\blast\\s+week\\b", Pattern.CASE_INSENSITIVE);
    // 一共 is "in total"; its 一 is not the weekday in 上周一.
    private static final String CHINESE_WEEKDAY = "(?:一(?!共)|[二三四五六七日天1-7])";
    private static final Pattern NARROWED_WEEK = Pattern.compile(
            "(?:上(?:个\\s*)?(?:周|星期|礼拜)(?:的)?\\s*)"
            + "(?:" + CHINESE_WEEKDAY + "|初|末|上半|下半|前半|后半|前几|后几)"
            + "|(?:周|星期|礼拜)" + CHINESE_WEEKDAY + "|周末|工作日"
            + "|\\b(?:mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?"
            + "|weekends?|weekdays?|first half|second half|start of last week|end of last week)\\b",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern COMPETING_DATE = Pattern.compile(
            "今天|昨天|前天|明天|后天|(?:本|这|下|上上|前一)(?:个)?(?:周|星期|礼拜)|[本上这个下]月|(?:过去|最近)\\s*[0-9一二三四五六七八九十]+\\s*[天日周]"
            + "|\\d{1,4}[-/]\\d{1,2}(?:[-/]\\d{1,4})?|\\d{1,2}\\s*[月日号]"
            + "|(?:上(?:个\\s*)?(?:周|星期|礼拜))(?:以来|之前|之后|以前|以后|至今)"
            + "|\\b(?:today|yesterday|tomorrow|this week|next week|last month|this month|next month|last week of|"
            + "past \\d+ days|last \\d+ days|since last week|before last week|after last week|until last week)\\b",
            Pattern.CASE_INSENSITIVE);

    record Range(LocalDate from, LocalDate to) { }
    private AssistantWeekScope() { }

    static Optional<Range> lastWeek(String text, LocalDate today) {
        var match = LAST_WEEK.matcher(text);
        if (!match.find() || match.find() || NARROWED_WEEK.matcher(text).find() || COMPETING_DATE.matcher(text).find()) {
            return Optional.empty();
        }
        LocalDate monday = today.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY)).minusWeeks(1);
        return Optional.of(new Range(monday, monday.plusDays(6)));
    }
}
