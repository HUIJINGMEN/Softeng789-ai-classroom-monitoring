import type {
  FaceEnrollmentCapture,
  FaceEnrollmentPose,
  FaceEnrollmentStatus,
  GuardianInput,
  Student,
  StudentLevel,
  StudentRecordStatus
} from '../types';
import { absoluteApiUrl, request } from './apiClient';
import { pageQuery, type PageResponse } from './pagination';

export interface StudentApiResponse {
  id: string;
  studentNumber: string;
  universityEmail: string;
  firstName: string;
  lastName: string;
  course: string;
  courses?: string[];
  courseOfferingIds?: string[];
  seat: string;
  programme: string;
  consentGiven: boolean;
  faceEnrollmentStatus: FaceEnrollmentStatus;
  registrationPhotoUrl: string | null;
  faceEnrollmentCaptures?: FaceEnrollmentCaptureApiResponse[];
  createdAt: string;
  updatedAt: string;
  status: 'ACTIVE' | 'WITHDRAWN';
  level: StudentLevel;
}

export interface FaceEnrollmentCaptureApiResponse {
  pose: FaceEnrollmentPose;
  label: string;
  photoUrl: string;
  qualityScore: number;
  poseScore: number;
  capturedAt: string;
  optional: boolean;
}

export interface FaceEnrollmentApiResponse {
  studentId: string;
  imageAccepted: boolean;
  aiVerified: boolean;
  status: FaceEnrollmentStatus;
  message: string;
  photoUrl: string | null;
  captures?: FaceEnrollmentCaptureApiResponse[];
}

export interface PendingStudentApiResponse {
  attendanceMode: "MANUAL" | "FACE";
  faceReviewState: string;
  id: string;
  /** Null until approval: the server issues the Student ID when an administrator approves the account. */
  studentNumber: string | null;
  universityEmail: string;
  fullName: string;
  requestedClasses: string[];
  faceEnrollmentStatus: FaceEnrollmentStatus;
  consentGiven: boolean;
  createdAt: string;
}

/** An administrator's student is approved at creation and gets the Student ID the server issued. */
export interface StaffCreateStudentResponse {
  studentId: string;
  fullName: string;
  studentNumber: string;
  approvalStatus: 'APPROVED';
  faceEnrollmentStatus: FaceEnrollmentStatus;
}

export interface StudentDirectoryItemApiResponse {
  student: StudentApiResponse;
  attendanceRate: number | null;
}

export interface StudentDirectoryFilters {
  query?: string;
  course?: string;
  level?: StudentLevel;
  sort?: 'name' | 'level' | 'attendance';
  direction?: 'asc' | 'desc';
}

export async function createStudentByStaff(payload: {
  universityEmail: string;
  firstName: string;
  lastName: string;
  programme: string;
  classOfferingIds: string[];
  consentGiven: boolean;
  level: StudentLevel;
  /** Main guardian first, up to three; recorded without verification. */
  guardians: GuardianInput[];
  captures: readonly FaceEnrollmentCapture[];
}): Promise<StaffCreateStudentResponse> {
  const formData = new FormData();
  const { captures, ...registration } = payload;
  formData.append(
    'registration',
    new Blob([JSON.stringify(registration)], { type: 'application/json' })
  );
  formData.append('metadata', JSON.stringify(captures.map(({ photo, ...capture }) => capture)));
  await appendCaptureImages(formData, captures);
  return request<StaffCreateStudentResponse>('/api/staff/students', {
    method: 'POST',
    body: formData
  });
}

export async function listStudents(): Promise<StudentApiResponse[]> {
  return request<StudentApiResponse[]>('/api/students');
}

export async function listStudentsPage(
  page: number,
  size: number
): Promise<PageResponse<StudentApiResponse>> {
  return request<PageResponse<StudentApiResponse>>(`/api/students/page?${pageQuery(page, size)}`);
}

export async function listStudentDirectory(
  page: number,
  size: number,
  filters: StudentDirectoryFilters
): Promise<PageResponse<StudentDirectoryItemApiResponse>> {
  const params = new URLSearchParams(pageQuery(page, size));
  if (filters.query?.trim()) params.set('query', filters.query.trim());
  if (filters.course) params.set('course', filters.course);
  if (filters.level) params.set('level', filters.level);
  if (filters.sort) params.set('sort', filters.sort);
  if (filters.direction) params.set('direction', filters.direction);
  return request<PageResponse<StudentDirectoryItemApiResponse>>(
    `/api/students/directory?${params.toString()}`
  );
}

export async function listPendingStudents(): Promise<PendingStudentApiResponse[]> {
  return request<PendingStudentApiResponse[]>('/api/admin/students/pending');
}

export async function approveStudent(id: string, identityConfirmed = false): Promise<StudentApiResponse> {
  return request<StudentApiResponse>(`/api/admin/students/${id}/approve`, { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identityConfirmed }) });
}

export async function rejectStudent(id: string): Promise<StudentApiResponse> {
  return request<StudentApiResponse>(`/api/admin/students/${id}/reject`, { method: 'POST' });
}

export async function updateStudentAccountStatus(
  id: string,
  accountStatus: 'active' | 'withdrawn'
): Promise<StudentApiResponse> {
  return request<StudentApiResponse>(`/api/admin/students/${id}/status`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: accountStatus === 'withdrawn' ? 'WITHDRAWN' : 'ACTIVE' })
  });
}

export async function getStudent(id: string): Promise<StudentApiResponse> {
  return request<StudentApiResponse>(`/api/students/${id}`);
}

export async function uploadFaceEnrollment(
  studentRecordId: string,
  captures: readonly FaceEnrollmentCapture[]
): Promise<FaceEnrollmentApiResponse> {
  const formData = new FormData();
  const metadata = captures.map(({ photo, ...capture }) => capture);
  formData.append('metadata', JSON.stringify(metadata));
  await appendCaptureImages(formData, captures);

  return request<FaceEnrollmentApiResponse>(
    `/api/students/${studentRecordId}/face-enrollment/captures`,
    {
      method: 'POST',
      body: formData
    }
  );
}

export function mapStudentApiToUi(
  student: StudentApiResponse,
  enrollment?: FaceEnrollmentApiResponse
): Student {
  const status = enrollment?.status ?? student.faceEnrollmentStatus;
  const photoUrl = enrollment?.photoUrl ?? student.registrationPhotoUrl;
  const captures = enrollment?.captures ?? student.faceEnrollmentCaptures ?? [];
  const courses = student.courses?.length ? student.courses : [student.course];

  return {
    recordId: student.id,
    id: student.studentNumber,
    studentNumber: student.studentNumber,
    name: `${student.firstName} ${student.lastName}`,
    course: student.course,
    courses,
    courseOfferingIds: student.courseOfferingIds ?? [],
    rate: null,
    status: recordStatus(status),
    accountStatus: student.status === 'WITHDRAWN' ? 'withdrawn' : 'active',
    program: student.programme,
    email: student.universityEmail,
    seat: student.seat,
    level: student.level,
    registrationPhoto: photoUrl ? absoluteApiUrl(photoUrl, student.updatedAt) : undefined,
    registeredAt: student.createdAt,
    consentRecorded: student.consentGiven,
    faceEnrollmentStatus: status,
    faceEnrollmentMessage: enrollment?.message,
    faceEnrollmentCaptures: captures.map((capture) => ({
      pose: capture.pose,
      label: capture.label,
      photo: absoluteApiUrl(capture.photoUrl, student.updatedAt),
      qualityScore: capture.qualityScore,
      poseScore: capture.poseScore,
      capturedAt: capture.capturedAt,
      optional: capture.optional
    }))
  };
}

async function dataUrlToFile(dataUrl: string, filename: string): Promise<File> {
  const response = await fetch(dataUrl);
  const blob = await response.blob();
  return new File([blob], filename, { type: blob.type || 'image/jpeg' });
}

async function appendCaptureImages(
  formData: FormData,
  captures: readonly FaceEnrollmentCapture[]
): Promise<void> {
  const images = await Promise.all(
    captures.map((capture) => dataUrlToFile(capture.photo, `${capture.pose}.jpg`))
  );
  images.forEach((image) => formData.append('images', image));
}

function recordStatus(status: FaceEnrollmentStatus): StudentRecordStatus {
  if (status === 'FAILED') return 'At risk';
  if (status === 'VERIFIED') return 'Active';
  return 'Enrolment pending';
}
