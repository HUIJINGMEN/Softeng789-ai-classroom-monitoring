package io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks;
import io.github.huijingmen.softeng789.classroommonitoring.dto.StudentProfileInput;
import java.time.LocalDate;
import java.util.List;
public final class SignupTestProfiles {
    private SignupTestProfiles() {}
    public static StudentProfileInput adult() {
        return new StudentProfileInput(LocalDate.of(2000,1,1),"School","","","",List.of(
                new StudentProfileInput.GuardianInput("Main Guardian","Parent","parent@example.test","+64 21 123 4567")));
    }
}
