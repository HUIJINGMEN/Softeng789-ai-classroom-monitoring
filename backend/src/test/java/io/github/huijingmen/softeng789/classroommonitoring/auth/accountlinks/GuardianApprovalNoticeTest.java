package io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks;

import io.github.huijingmen.softeng789.classroommonitoring.entity.*;
import io.github.huijingmen.softeng789.classroommonitoring.repository.StudentGuardianRepository;
import java.time.LocalDate;
import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.annotation.*;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.MailSendException;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.test.context.junit.jupiter.SpringJUnitConfig;
import org.springframework.transaction.*;
import org.springframework.transaction.event.TransactionalEventListenerFactory;
import org.springframework.transaction.support.*;
import org.mockito.ArgumentCaptor;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

@SpringJUnitConfig(GuardianApprovalNoticeTest.Config.class)
class GuardianApprovalNoticeTest {
    @Configuration static class Config {
        @Bean StudentGuardianRepository guardians() { return mock(StudentGuardianRepository.class); }
        @Bean JavaMailSender sender() { return mock(JavaMailSender.class); }
        @Bean GuardianApprovalNotice notices(StudentGuardianRepository guardians,ApplicationEventPublisher events,
                org.springframework.beans.factory.ObjectProvider<JavaMailSender> senders) {
            return new GuardianApprovalNotice(guardians,events,senders,"smtp","school@example.test");
        }
        @Bean TransactionalEventListenerFactory eventListenerFactory() { return new TransactionalEventListenerFactory(); }
        @Bean PlatformTransactionManager manager() { return new AbstractPlatformTransactionManager() {
            @Override protected Object doGetTransaction() { return new Object(); }
            @Override protected void doBegin(Object transaction,TransactionDefinition definition) {}
            @Override protected void doCommit(DefaultTransactionStatus status) {}
            @Override protected void doRollback(DefaultTransactionStatus status) {}
        }; }
    }
    @Autowired GuardianApprovalNotice notices;
    @Autowired StudentGuardianRepository guardians;
    @Autowired JavaMailSender sender;
    @Autowired PlatformTransactionManager manager;
    Student student;
    @BeforeEach void setup() {
        reset(guardians,sender);student=new Student();
        org.springframework.test.util.ReflectionTestUtils.setField(student,"id",UUID.randomUUID());student.setFirstName("Sample");student.setLastName("Student");
        student.setDateOfBirth(LocalDate.now().minusYears(12));
        var g=new StudentGuardian(student.getId(), 1);
        g.replace("Guardian","Parent","guardian@example.test","020000000");
        g.verify(StudentSignupProfiles.GUARDIAN_NOTICE);
        when(guardians.findByStudentIdAndPosition(student.getId(), (short) 1)).thenReturn(Optional.of(g));
    }
    @Test void sendsOneMinimalNoLinkNoticeOnlyAfterCommit() {
        new TransactionTemplate(manager).executeWithoutResult(s -> {
            notices.approved(student,true);verifyNoInteractions(sender);
        });
        var message=ArgumentCaptor.forClass(SimpleMailMessage.class);
        verify(sender).send(message.capture());
        assertThat(message.getValue().getTo()).containsExactly("guardian@example.test");
        assertThat(message.getValue().getText()).contains("Sample Student","approved","on.","withdraw","administrator")
            .doesNotContain("http",student.getId().toString(),"020000000");
        assertThat(new GuardianApprovalNotice.Notice("guardian@example.test","Sample Student",true).toString())
            .doesNotContain("guardian@example.test","Sample Student");
    }
    @Test void rollbackAndCallsWithoutTransactionNeverSend() {
        new TransactionTemplate(manager).executeWithoutResult(s -> {notices.approved(student,true);s.setRollbackOnly();});
        notices.approved(student,true);verifyNoInteractions(sender);
    }
    @Test void adultAndUnverifiedGuardianNeverReceiveNotice() {
        student.setDateOfBirth(LocalDate.now().minusYears(22));
        new TransactionTemplate(manager).executeWithoutResult(s -> notices.approved(student,false));
        student.setDateOfBirth(LocalDate.now().minusYears(12));
        var unverified=new StudentGuardian(student.getId(), 1);unverified.replace("Guardian","Parent","guardian@example.test","020000000");
        when(guardians.findByStudentIdAndPosition(student.getId(), (short) 1)).thenReturn(Optional.of(unverified));
        new TransactionTemplate(manager).executeWithoutResult(s -> notices.approved(student,false));
        verifyNoInteractions(sender);
    }
    @Test void uncertainTransportDoesNotUndoApprovalOrRetry() {
        doThrow(new MailSendException("Simulated uncertain transport")).when(sender).send(any(SimpleMailMessage.class));
        assertThatCode(() -> new TransactionTemplate(manager).executeWithoutResult(s -> notices.approved(student,false)))
            .doesNotThrowAnyException();
        verify(sender,times(1)).send(any(SimpleMailMessage.class));
    }
}
