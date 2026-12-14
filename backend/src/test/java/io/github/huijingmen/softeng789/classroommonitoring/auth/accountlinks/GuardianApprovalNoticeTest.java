package io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks;

import io.github.huijingmen.softeng789.classroommonitoring.entity.*;
import io.github.huijingmen.softeng789.classroommonitoring.repository.StudentGuardianRepository;
import java.time.LocalDate;
import java.util.*;
import java.util.concurrent.*;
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
        @Bean(destroyMethod="shutdown") ExecutorService applicationTaskExecutor() {
            return Executors.newSingleThreadExecutor();
        }
        @Bean GuardianApprovalNotice notices(StudentGuardianRepository guardians,ApplicationEventPublisher events,
                org.springframework.beans.factory.ObjectProvider<JavaMailSender> senders, ExecutorService executor) {
            return new GuardianApprovalNotice(guardians,events,senders,executor,"smtp","school@example.test");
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
    @Autowired ExecutorService executor;
    Student student;
    private void drain() throws Exception {
        executor.submit(() -> {}).get(5,TimeUnit.SECONDS);
    }
    @BeforeEach void setup() {
        reset(guardians,sender);student=new Student();
        org.springframework.test.util.ReflectionTestUtils.setField(student,"id",UUID.randomUUID());student.setFirstName("Sample");student.setLastName("Student");
        student.setDateOfBirth(LocalDate.now().minusYears(12));
        var g=new StudentGuardian(student.getId(), 1);
        g.replace("Guardian","Parent","guardian@example.test","020000000");
        g.verify(StudentSignupProfiles.GUARDIAN_NOTICE);
        when(guardians.findByStudentIdAndPosition(student.getId(), (short) 1)).thenReturn(Optional.of(g));
    }
    @Test void sendsOneMinimalNoLinkNoticeOnlyAfterCommit() throws Exception {
        new TransactionTemplate(manager).executeWithoutResult(s -> {
            notices.approved(student,true);verifyNoInteractions(sender);
        });
        drain();
        var message=ArgumentCaptor.forClass(SimpleMailMessage.class);
        verify(sender).send(message.capture());
        assertThat(message.getValue().getTo()).containsExactly("guardian@example.test");
        assertThat(message.getValue().getText()).contains("Sample Student","approved","on.","withdraw","administrator")
            .doesNotContain("http",student.getId().toString(),"020000000");
        assertThat(new GuardianApprovalNotice.Notice("guardian@example.test","Sample Student",true).toString())
            .doesNotContain("guardian@example.test","Sample Student");
    }
    @Test void slowSmtpDoesNotBlockApprovalOrRunInTheTransactionThread() throws Exception {
        var started=new CountDownLatch(1);
        var release=new CountDownLatch(1);
        doAnswer(call -> {
            started.countDown();
            release.await();
            return null;
        }).when(sender).send(any(SimpleMailMessage.class));
        var approval=CompletableFuture.runAsync(() ->
            new TransactionTemplate(manager).executeWithoutResult(s -> notices.approved(student,true)));
        try {
            assertThat(started.await(5,TimeUnit.SECONDS)).isTrue();
            approval.get(5,TimeUnit.SECONDS);
        } finally {
            release.countDown();
            drain();
        }
        verify(sender).send(any(SimpleMailMessage.class));
    }
    @Test void rollbackAndCallsWithoutTransactionNeverSend() throws Exception {
        new TransactionTemplate(manager).executeWithoutResult(s -> {notices.approved(student,true);s.setRollbackOnly();});
        notices.approved(student,true);drain();verifyNoInteractions(sender);
    }
    @Test void adultAndUnverifiedGuardianNeverReceiveNotice() throws Exception {
        student.setDateOfBirth(LocalDate.now().minusYears(22));
        new TransactionTemplate(manager).executeWithoutResult(s -> notices.approved(student,false));
        student.setDateOfBirth(LocalDate.now().minusYears(12));
        var unverified=new StudentGuardian(student.getId(), 1);unverified.replace("Guardian","Parent","guardian@example.test","020000000");
        when(guardians.findByStudentIdAndPosition(student.getId(), (short) 1)).thenReturn(Optional.of(unverified));
        new TransactionTemplate(manager).executeWithoutResult(s -> notices.approved(student,false));
        drain();
        verifyNoInteractions(sender);
    }
    @Test void uncertainTransportDoesNotUndoApprovalOrRetry() throws Exception {
        doThrow(new MailSendException("Simulated uncertain transport")).when(sender).send(any(SimpleMailMessage.class));
        assertThatCode(() -> new TransactionTemplate(manager).executeWithoutResult(s -> notices.approved(student,false)))
            .doesNotThrowAnyException();
        drain();
        verify(sender,times(1)).send(any(SimpleMailMessage.class));
    }
}
