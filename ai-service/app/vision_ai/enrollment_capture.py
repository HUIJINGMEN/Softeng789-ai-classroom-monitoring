"""Shared capture order and safe diagnostics for enrollment."""

POSES = ['front', 'slight_left', 'left', 'slight_right', 'right', 'chin_up', 'chin_down']


class EnrollmentRejected(ValueError):
    """Capture diagnostics never include images, templates or model internals."""

    def __init__(self, capture_number: int, reasons: list[str]):
        self.detail = {
            'code': 'ENROLLMENT_CAPTURE_REJECTED',
            'captureNumber': capture_number,
            'reasons': reasons,
        }
        super().__init__(f'Capture {capture_number}: ' + ', '.join(reasons))
