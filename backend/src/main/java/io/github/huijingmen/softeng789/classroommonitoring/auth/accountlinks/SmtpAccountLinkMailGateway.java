package io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.stereotype.Component;

@Component
@ConditionalOnProperty(name = "app.auth.account-email.provider", havingValue = "smtp")
public class SmtpAccountLinkMailGateway implements AccountLinkMailGateway {
    private final JavaMailSender sender;
    private final String from;
    public SmtpAccountLinkMailGateway(JavaMailSender sender, @Value("${app.auth.account-email.from:}") String from) {
        this.sender = sender; this.from = from;
    }
    public boolean available() { return true; }
    public void send(String email, AccountLinkPurpose purpose, String link) {
        var message = new SimpleMailMessage();
        message.setFrom(from); message.setTo(email);
        message.setSubject(switch(purpose) {
            case PASSWORD_RESET -> "ClassLens — reset your password";
            case GUARDIAN_FACE_CONSENT -> "ClassLens — review guardian face-data consent";
            case GUARDIAN_FACE_WITHDRAWAL -> "ClassLens — withdraw face-data consent";
            default -> "ClassLens — verify your email";
        });
        message.setText((purpose == AccountLinkPurpose.GUARDIAN_FACE_CONSENT
                ? "Review the separate face-data consent for your student. This does not grant signup permission. For CARES, images are sent to the laboratory server and enrolment photos are stored there. The current integration has no remote delete API. Withdrawal stops ClassLens processing and reference use but does not delete the laboratory's stored photos. A CARES backup notice also covers an encrypted local backup template.\n\n"
                : purpose == AccountLinkPurpose.GUARDIAN_FACE_WITHDRAWAL
                ? "Review withdrawal of face-data consent for students currently listing your email. Manual attendance and class access remain available. This stops ClassLens processing and reference use; it does not delete enrolment photos stored by the CARES laboratory.\n\n"
                : purpose == AccountLinkPurpose.GUARDIAN_VERIFICATION
                ? "A student has named you as their parent or guardian. Open this link to review the signup request. This is not permission for face recognition.\n\n"
                : "") + "Use this single-use link within 30 minutes:\n\n" + link
                + "\n\nIf you did not request it, ignore this message. Your account has not been changed."
                + "\nNever forward this link or share it with anyone.");
        sender.send(message);
    }
}
