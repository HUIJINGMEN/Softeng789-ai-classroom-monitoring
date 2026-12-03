package io.github.huijingmen.softeng789.classroommonitoring.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Embeddable;

@Embeddable
public class StudentParentContact {
    @Column(name = "phone", nullable = false, length = 32)
    private String phone;
    @Column(name = "email", nullable = false, length = 254)
    private String email;

    protected StudentParentContact() {}
    public StudentParentContact(String phone, String email) { this.phone = phone; this.email = email; }
    public String getPhone() { return phone; }
    public String getEmail() { return email; }
    @Override public String toString() { return "StudentParentContact[redacted]"; }
}
