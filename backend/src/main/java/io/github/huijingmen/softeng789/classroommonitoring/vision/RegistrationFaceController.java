package io.github.huijingmen.softeng789.classroommonitoring.vision;

import io.github.huijingmen.softeng789.classroommonitoring.service.SessionAuthService;
import io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks.GuardianFacePolicy;
import io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks.SignupConsentPolicy;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.multipart.MultipartFile;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.web.bind.annotation.*;

@RestController
public class RegistrationFaceController {
    private final RegistrationFaceService service;
    private final SessionAuthService auth;
    private final VisionGateway gateway;
    private final VisionProviderPolicy provider;
    private final GuardianFacePolicy face;
    private final CaptureCheckLimiter limiter;
    public RegistrationFaceController(RegistrationFaceService service, SessionAuthService auth, VisionGateway gateway, VisionProviderPolicy provider,
            GuardianFacePolicy face, CaptureCheckLimiter limiter) {
        this.face=face; this.limiter=limiter;
        this.service = service; this.auth = auth; this.gateway = gateway;
        this.provider = provider;
    }
    @ModelAttribute
    void noCache(jakarta.servlet.http.HttpServletResponse response) { response.setHeader("Cache-Control", "no-store"); }

    @GetMapping("/api/auth/registration-options")
    public Map<String, Object> options() {
        return Map.of("faceEnabled", gateway.enabled(), "noticeVersion", service.notice(), "provider", provider.provider(),
                "localBackup", provider.hasLocalBackup(), "minorFaceEnabled", face.minorsEnabled(),
                "minorNoticeVersion",face.minorNotice(),"termsVersion",SignupConsentPolicy.TERMS,
                "privacyVersion",SignupConsentPolicy.PRIVACY);
    }
    @GetMapping("/api/admin/students/{id}/registration-face")
    public RegistrationFaceService.Review review(@PathVariable UUID id,
            @RequestHeader(value = "Authorization", required = false) String token) {
        auth.requireAdmin(token); return service.review(id);
    }
    @GetMapping("/api/auth/students/{id}/registration-attendance")
    public RegistrationFaceService.Summary summary(@PathVariable UUID id,
            @RequestHeader(value = "Authorization", required = false) String token) {
        auth.requireStudentSelf(token, id); return service.summary(id);
    }
    @PostMapping(path="/api/auth/students/{id}/registration-captures",consumes="multipart/form-data")
    public RegistrationFaceService.Summary submit(@PathVariable UUID id,
            @RequestHeader(value="Authorization",required=false) String token, HttpServletRequest request,
            @RequestPart(required=false) String metadata, @RequestPart(required=false) List<MultipartFile> images,
            @RequestParam(required=false) Boolean consentGiven, @RequestParam(required=false) String noticeVersion,
            @RequestParam(required=false) Boolean adultConfirmed) {
        auth.requireStudentSelf(token,id);
        limiter.acquireSubmission(id,request.getRemoteAddr());
        return service.submitCaptures(id,consentGiven,noticeVersion,adultConfirmed,metadata,images);
    }
    @PutMapping("/api/auth/students/{id}/registration-attendance/manual")
    public void manual(@PathVariable UUID id,
            @RequestHeader(value = "Authorization", required = false) String token) {
        auth.requireStudentSelf(token, id); service.useManual(id);
    }
}
