package io.github.huijingmen.softeng789.classroommonitoring.assistant;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import static io.github.huijingmen.softeng789.classroommonitoring.assistant.AssistantModels.*;
import static org.assertj.core.api.Assertions.assertThat;

class AssistantPlanPolicyTest {
    private final LocalDate date = LocalDate.of(2026, 10, 5);
    private final Context context = new Context(Intent.ATTENDANCE, UUID.randomUUID(), "Ana", date, date, "");
    private Plan plan(Intent intent) {
        return new Plan(intent, "", "", date.plusDays(12), date.plusDays(12), true, "en", "QWEN:test");
    }
    private Plan apply(Question question, Plan suggestion) {
        return AssistantPlanPolicy.apply(question, suggestion, date);
    }
    @Test void chineseQuestionsNeverDependOnTheModelsLanguageChoice() {
        assertThat(apply(new Question("Ana 来了吗？", List.of(), null, null), plan(Intent.ATTENDANCE)).language()).isEqualTo("zh");
    }
    @Test void nextDayUsesSelectedSingleDateNotServerToday() {
        for (var message : List.of("那她第二天呢？", "次日呢", "What about the next day?")) {
            var result = apply(new Question(message, List.of(), context, null), plan(Intent.ATTENDANCE));
            assertThat(result.dateFrom()).isEqualTo(date.plusDays(1));
            assertThat(result.dateTo()).isEqualTo(date.plusDays(1));
        }
    }
    @Test void ambiguousRangeAndWriteRequestsNeverBecomeAllowedQueries() {
        var range = new Context(Intent.ATTENDANCE, context.studentId(), "Ana", date, date.plusDays(2), "");
        assertThat(apply(new Question("第二天呢？", List.of(), range, null), plan(Intent.ATTENDANCE)).intent()).isEqualTo(Intent.UNSUPPORTED);
        assertThat(apply(new Question("第二天呢？", List.of(), context, null), plan(Intent.UNSUPPORTED)).intent()).isEqualTo(Intent.UNSUPPORTED);
        assertThat(apply(new Question("明天呢？", List.of(), context, null), plan(Intent.ATTENDANCE)).dateFrom()).isEqualTo(date.plusDays(12));
    }
    @Test void explicitStudentReferencesPreserveSelectedIdentityWithoutReplacingAnotherNamedStudent() {
        var suggestion = new Plan(Intent.PAYMENTS,"Ana","",date,date,false,"en","QWEN:test");
        var result = apply(new Question("What is this student's current payment status?",List.of(),context,null),suggestion);
        assertThat(result.usePreviousStudent()).isTrue(); assertThat(result.studentQuery()).isEmpty();
        var another = new Plan(Intent.PAYMENTS,"Sam","",date,date,false,"en","QWEN:test");
        assertThat(apply(new Question("Is this student Sam?",List.of(),context,null),another).studentQuery()).isEqualTo("Sam");
    }
    @Test void genericPaymentReadAliasesCannotInheritHistoricalOrPersonalFilters() {
        for (var message : List.of("chack the payments stats","check the payment status","billing overview")) {
            var result = apply(new Question(message,List.of(),context,null),plan(Intent.UNSUPPORTED));
            assertThat(result.intent()).isEqualTo(Intent.PAYMENTS); assertThat(result.studentQuery()).isEmpty();
            assertThat(result.courseQuery()).isEmpty(); assertThat(result.usePreviousStudent()).isFalse();
            assertThat(result.dateFrom()).isEqualTo(date);
        }
        for (var message : List.of("check payment stats last month","check payment status and approve it","delete payment status","check Sam payment status")) {
            assertThat(apply(new Question(message,List.of(),context,null),plan(Intent.UNSUPPORTED)).intent()).isEqualTo(Intent.UNSUPPORTED);
        }
    }
    @Test void fullLastWeekNeverIncludesMondayOfTheCurrentWeek() {
        var today = LocalDate.of(2026, 12, 14);
        for (String message : List.of("上周谁缺勤？", "上周谁缺勤了？", "谁上周没来上课？", "查一下上周 COMPSCI 335 的缺勤记录",
                "给我看上个礼拜的出勤情况", "请问上星期有哪些缺勤记录？", "Who was absent last week?",
                "Could you list the class absences for last week?", "请帮我把上周整周的考勤列出来",
                "上周一共有谁缺勤", "上星期一共多少次缺勤")) {
            var question = new Question(message, List.of(), null, null);
            var incorrectlyIncludesToday = new Plan(Intent.ABSENCES, "", "", today.minusWeeks(1), today, false, "en", "QWEN:test");
            var result = AssistantPlanPolicy.apply(question, incorrectlyIncludesToday, today);
            assertThat(result.dateFrom()).isEqualTo(LocalDate.of(2026, 12, 7));
            assertThat(result.dateTo()).isEqualTo(LocalDate.of(2026, 12, 13));
        }
    }
    @Test void lastWeekKeepsWeekdayAndWriteQueriesOutOfTheWholeWeekRule() {
        for (String message : List.of("上周三谁缺勤？", "Was anyone absent on Wednesday last week?", "删除上周的缺勤记录")) {
            var suggestion = plan(Intent.UNSUPPORTED);
            var result = apply(new Question(message, List.of(), null, null), suggestion);
            assertThat(result.intent()).isEqualTo(Intent.UNSUPPORTED);
            assertThat(result.dateFrom()).isEqualTo(suggestion.dateFrom());
        }
        var weekday = plan(Intent.ABSENCES);
        var result = apply(new Question("上周三谁缺勤？", List.of(), null, null), weekday);
        assertThat(result.dateTo()).isEqualTo(weekday.dateTo());
    }
    @Test void calendarOverridesDoNotDiscardNarrowDaysOrCombineMultiplePeriods() {
        for (String message : List.of("上周三谁缺勤了？", "上周的星期四是谁没来？", "上周末的课表",
                "上周一谁缺勤？", "上周一一共多少次缺勤？",
                "上周工作日的考勤", "上周到今天谁缺勤？", "对比上周和本周的缺勤", "上周 12 月 10 日缺勤",
                "Show absences on Monday last week", "Show absences from last week until yesterday",
                "Compare absences last week and this week")) {
            var suggestion = plan(Intent.ABSENCES);
            var result = apply(new Question(message, List.of(), null, null), suggestion);
            assertThat(result.dateFrom()).as(message).isEqualTo(suggestion.dateFrom());
            assertThat(result.dateTo()).as(message).isEqualTo(suggestion.dateTo());
        }
    }
}
