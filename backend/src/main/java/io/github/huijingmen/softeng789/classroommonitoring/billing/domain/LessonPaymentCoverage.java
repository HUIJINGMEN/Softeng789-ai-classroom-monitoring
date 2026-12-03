package io.github.huijingmen.softeng789.classroommonitoring.billing.domain;

/** Payment coverage for one scheduled lesson, independent of its attendance and credit usage. */
public enum LessonPaymentCoverage {
    COVERED,
    PAYMENT_DUE,
    PAYMENT_UNDER_REVIEW,
    NOT_COVERED,
    NOT_REQUIRED
}
