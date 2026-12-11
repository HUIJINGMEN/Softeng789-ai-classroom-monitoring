/** The contact information policy (version registration-guardian-contact-v1), shown at signup and in the profile. */
export default function ContactPolicyContent() {
  return <>
    <h3>Your main parent or guardian</h3>
    <p>Add the full name, relationship, email and phone number of your main parent or guardian. You can add up to two more. You confirm you are authorised to provide these details and that each person knows their details are being shared with the school.</p>
    <h3>Guardian checks for students under 18</h3>
    <p>If you are under 18, your main guardian receives an email to verify their address and give permission for this signup, and the school confirms the relationship before approving your account. This permission does not cover face recognition or camera features.</p>
    <p>If you later change the main guardian’s email, their email check and permission start again. If you change their name or relationship, the school confirms the relationship again.</p>
    <h3>Why accurate details matter</h3>
    <p>The school may use these contacts for student administration, attendance, account enquiries and urgent communication. False, borrowed or unreachable details can prevent important messages from reaching the right person and delay account review or assistance.</p>
    <h3>Keep information up to date</h3>
    <p>Check the details before submitting and update them in your profile if they change. You are responsible for providing accurate information. Apart from the main guardian’s email check above, entering a phone number or email does not verify ownership or deliverability.</p>
  </>;
}
