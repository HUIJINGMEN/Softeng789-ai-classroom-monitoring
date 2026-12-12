package io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks;
import io.github.huijingmen.softeng789.classroommonitoring.repository.StudentRepository;
import io.github.huijingmen.softeng789.classroommonitoring.service.SessionAuthService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.util.UUID;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;
@RestController
public class GuardianFaceController {
    private final GuardianFaceConsents consent;
    private final SessionAuthService sessions;
    private final StudentRepository students;
    public GuardianFaceController(GuardianFaceConsents consent,SessionAuthService sessions,StudentRepository students) {
        this.consent=consent;this.sessions=sessions;this.students=students;
    }
    @ModelAttribute void noCache(jakarta.servlet.http.HttpServletResponse response) { response.setHeader("Cache-Control","no-store"); }
    @PostMapping("/api/auth/signup/guardian-face")
    @ResponseStatus(ACCEPTED)
    public void request(@RequestHeader(value="Authorization",required=false) String header) {
        var principal=sessions.resolve(sessions.extractToken(header));
        if(principal==null || !"STUDENT".equals(principal.role())) throw new ResponseStatusException(FORBIDDEN,"Student account required.");
        consent.request(principal.id());
    }
    public record Lookup(@NotBlank @Size(max=255) String query) {
        @Override public String toString() { return "GuardianWithdrawalLookup[redacted]"; }
    }
    public record Subject(UUID id,String name,String studentNumber,String approvalStatus) {}
    @PostMapping("/api/admin/guardian-face/inspect")
    public Subject inspect(@RequestHeader(value="Authorization",required=false) String header,@Valid @RequestBody Lookup request) {
        sessions.requireAdmin(header);
        var s=(request.query().trim().contains("@")
                ? students.findByUniversityEmailIgnoreCase(request.query().trim())
                : students.findByStudentNumberIgnoreCase(request.query().trim()))
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND,"Student not found."));
        return new Subject(s.getId(),s.getFullName(),s.getStudentNumber(),s.getApprovalStatus());
    }
    public record Withdrawal(@NotNull UUID studentId,@NotBlank String method,@AssertTrue boolean guardianRequested) {}
    @PostMapping("/api/admin/guardian-face/withdraw")
    @ResponseStatus(NO_CONTENT)
    public void withdraw(@RequestHeader(value="Authorization",required=false) String header,@Valid @RequestBody Withdrawal request) {
        consent.adminWithdraw(request.studentId(),request.method(),sessions.requireAdmin(header));
    }
}
