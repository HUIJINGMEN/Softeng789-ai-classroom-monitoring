package io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks;
import io.github.huijingmen.softeng789.classroommonitoring.entity.Student;
import io.github.huijingmen.softeng789.classroommonitoring.repository.StudentGuardianRepository;
import java.time.LocalDate;
import java.util.concurrent.Executor;
import java.util.concurrent.RejectedExecutionException;
import org.springframework.beans.factory.annotation.Qualifier;
import io.github.huijingmen.softeng789.classroommonitoring.service.SessionClock;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionalEventListener;
import org.springframework.transaction.event.TransactionPhase;

/** One post-commit attempt, no retry after uncertain transport outcome, no contact logging. */
@Component
public class GuardianApprovalNotice {
    public record Notice(String email,String name,boolean face) {
        @Override public String toString() { return "GuardianApprovalNotice[redacted]"; }
    }
    private final StudentGuardianRepository guardians;
    private final ApplicationEventPublisher events;
    private final ObjectProvider<JavaMailSender> senders;
    private final Executor executor;
    private final String provider;
    private final String from;
    public GuardianApprovalNotice(StudentGuardianRepository guardians,ApplicationEventPublisher events,
            ObjectProvider<JavaMailSender> senders, @Qualifier("applicationTaskExecutor") Executor executor,
            @Value("${app.auth.account-email.provider:disabled}") String provider,
            @Value("${app.auth.account-email.from:}") String from) {
        this.executor=executor;this.guardians=guardians;this.events=events;this.senders=senders;this.provider=provider;this.from=from;
    }
    public void approved(Student student,boolean face) {
        if(!GuardianFacePolicy.minor(student.getDateOfBirth(), LocalDate.now(SessionClock.AUCKLAND))) return;
        guardians.findByStudentIdAndPosition(student.getId(), (short) 1).filter(g -> g.getEmailVerifiedAt()!=null)
            .ifPresent(g -> events.publishEvent(new Notice(g.getEmail(),student.getFullName(),face)));
    }
    @TransactionalEventListener(phase=TransactionPhase.AFTER_COMMIT)
    public void enqueue(Notice notice) {
        if(!"smtp".equals(provider)) return;
        try {
            executor.execute(() -> {
                try { send(notice); }
                catch (RuntimeException uncertain) {
                    // Provider exceptions may contain contacts. Never log or retry an uncertain outcome.
                }
            });
        } catch (RejectedExecutionException unavailable) {
            // Approval has committed. Never fall back to SMTP on the request thread.
        }
    }
    private void send(Notice notice) {
        var sender=senders.getIfAvailable(); if(sender==null) return;
        var message=new SimpleMailMessage(); message.setFrom(from);message.setTo(notice.email());
        message.setSubject("ClassLens — student registration approved");
        message.setText(notice.name()+" has been approved.\nFace attendance is "+(notice.face()?"on.":"off; manual attendance is available.")
            +"\nTo withdraw face-data consent, use 'Parent or guardian? Withdraw face-data consent' on the sign-in page, "
            +"or contact the school and ask an administrator to record your withdrawal. No email link is needed for the school route.");
        sender.send(message);
    }
}
