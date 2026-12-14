package io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks;
import io.github.huijingmen.softeng789.classroommonitoring.dto.*;
import io.github.huijingmen.softeng789.classroommonitoring.service.SessionAuthService;
import com.fasterxml.jackson.annotation.*;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import jakarta.servlet.http.HttpServletResponse;
import java.util.UUID;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;
@RestController
@RequestMapping("/api/auth")
public class StudentSignupController {
    private final StudentSignupProfiles profiles;
    private final StudentContactVerification verification;
    private final SessionAuthService sessions;
    private final GuardianFaceConsents face;
    private final AccountLinkProofs proofs;
    public StudentSignupController(StudentSignupProfiles profiles, StudentContactVerification verification, SessionAuthService sessions,
            GuardianFaceConsents face, AccountLinkProofs proofs) {
        this.face=face; this.proofs=proofs; this.profiles=profiles; this.verification=verification; this.sessions=sessions;
    }
    public record ContactRequest(@NotNull AccountLinkPurpose purpose) {}
    // Field binding distinguishes an omitted choice from an explicit null.
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public static final class Confirmation {
        @JsonProperty private String token;
        @JsonProperty private boolean signupPermission;
        @JsonProperty @Size(max=80) private String noticeVersion;
        @JsonProperty @JsonSetter(nulls=Nulls.FAIL) private Boolean faceConsent;
        @JsonProperty private boolean withdrawalConfirmed;
        @JsonProperty private boolean guardianAttested;
        @JsonProperty @Size(max=80) private String termsVersion;
        @JsonProperty @Size(max=80) private String privacyVersion;
        @JsonProperty @Size(max=80) private String faceNoticeVersion;
        @JsonCreator
        public Confirmation() {}
        @JsonCreator(mode=JsonCreator.Mode.DISABLED)
        public Confirmation(String token, boolean signupPermission, String noticeVersion, Boolean faceConsent,
                boolean withdrawalConfirmed, boolean guardianAttested, String termsVersion, String privacyVersion,
                String faceNoticeVersion) {
            this.token=token;
            this.signupPermission=signupPermission;
            this.noticeVersion=noticeVersion;
            this.faceConsent=faceConsent;
            this.withdrawalConfirmed=withdrawalConfirmed;
            this.guardianAttested=guardianAttested;
            this.termsVersion=termsVersion;
            this.privacyVersion=privacyVersion;
            this.faceNoticeVersion=faceNoticeVersion;
        }
        public String token() { return token; }
        public boolean signupPermission() { return signupPermission; }
        public String noticeVersion() { return noticeVersion; }
        public Boolean faceConsent() { return faceConsent; }
        public boolean withdrawalConfirmed() { return withdrawalConfirmed; }
        public boolean guardianAttested() { return guardianAttested; }
        public String termsVersion() { return termsVersion; }
        public String privacyVersion() { return privacyVersion; }
        public String faceNoticeVersion() { return faceNoticeVersion; }
        @Override public String toString() { return "ContactConfirmation[redacted]"; }
    }
    private UUID self(String header) {
        var principal=sessions.resolve(sessions.extractToken(header));
        if (principal==null || !"STUDENT".equals(principal.role())) throw new ResponseStatusException(FORBIDDEN,"Student account required.");
        return principal.id();
    }
    @GetMapping("/signup/profile")
    public StudentProfileResponse profile(@RequestHeader(value="Authorization",required=false) String header, HttpServletResponse response) {
        response.setHeader("Cache-Control","no-store");
        return profiles.read(self(header));
    }
    @PutMapping("/signup/profile")
    public StudentProfileResponse update(@RequestHeader(value="Authorization",required=false) String header,
            @Valid @RequestBody UpdateSelfProfileRequest request, HttpServletResponse response) {
        response.setHeader("Cache-Control","no-store");
        return profiles.update(self(header),request);
    }
    @PostMapping("/signup/verification")
    @ResponseStatus(ACCEPTED)
    public void request(@RequestHeader(value="Authorization",required=false) String header, @Valid @RequestBody ContactRequest request) {
        verification.request(self(header),request.purpose());
    }
    @PostMapping("/account-links/confirm-contact")
    @ResponseStatus(NO_CONTENT)
    public void confirm(@Valid @RequestBody Confirmation request) {
        var purpose=proofs.inspect(request.token()).purpose();
        if(purpose==AccountLinkPurpose.GUARDIAN_FACE_CONSENT || purpose==AccountLinkPurpose.GUARDIAN_FACE_WITHDRAWAL)
            face.confirm(request.token(),Boolean.TRUE.equals(request.faceConsent()),request.withdrawalConfirmed(),request.noticeVersion());
        else verification.confirm(request);
    }
}