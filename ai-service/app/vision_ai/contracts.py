"""Provider-neutral wire types. No model, transport, identity or persistence dependencies.

Providers keep returning dictionaries. The HTTP boundary validates these same types
before returning them, so a model replacement cannot silently change the API shape.
"""
from functools import lru_cache
from typing import Annotated, Literal, TypeVar, cast

from pydantic import ConfigDict, Field, FiniteFloat, TypeAdapter, ValidationError, with_config
from typing_extensions import NotRequired, TypeAliasType, TypedDict

Unit = Annotated[FiniteFloat, Field(ge=0, le=1)]
Score = Annotated[FiniteFloat, Field(ge=-1, le=1)]
Version = Annotated[str, Field(min_length=1, max_length=255)]
Provider = Literal['cares', 'local', 'cares+local', 'openvino']
LocalTemplates = Annotated[list[Annotated[list[FiniteFloat], Field(min_length=128, max_length=128)]],
                           Field(min_length=1, max_length=7)]
OpenVinoTemplates = Annotated[list[Annotated[list[FiniteFloat], Field(min_length=256, max_length=256)]],
                              Field(min_length=1, max_length=7)]
# Joint ordering and units remain the laboratory's layout, not inferred action labels.
Keypoints = TypeAliasType('Keypoints', list[FiniteFloat | 'Keypoints'])


@with_config(ConfigDict(strict=True, extra='forbid'))
class FaceBox(TypedDict):
    x: Unit
    y: Unit
    width: Unit
    height: Unit


@with_config(ConfigDict(strict=True, extra='forbid'))
class CaresReference(TypedDict):
    provider: Literal['cares']
    schemaVersion: Literal[1]
    subjectId: Annotated[str, Field(pattern=r'^classlens_[0-9a-f]{32}$')]


@with_config(ConfigDict(strict=True, extra='forbid'))
class CombinedTemplates(TypedDict):
    cares: CaresReference
    local: LocalTemplates


EnrollmentTemplates = LocalTemplates | OpenVinoTemplates | CaresReference | CombinedTemplates


@with_config(ConfigDict(strict=True, extra='forbid'))
class FaceSubject(TypedDict):
    studentId: str
    modelVersion: Version
    templates: EnrollmentTemplates


@with_config(ConfigDict(strict=True, extra='forbid'))
class CaptureCheckResult(TypedDict):
    accepted: bool
    reasons: Annotated[list[str], Field(max_length=3)]


@with_config(ConfigDict(strict=True, extra='forbid'))
class EnrollmentResult(TypedDict):
    templates: EnrollmentTemplates
    modelVersion: Version
    qualityPassed: bool
    padStatus: Literal['NOT_PERFORMED']
    poseStatus: Literal['TEACHER_REVIEW_REQUIRED']
    identityStatus: NotRequired[Literal['TEACHER_REVIEW_REQUIRED']]
    provider: NotRequired[Provider]
    fallback: NotRequired[bool]


@with_config(ConfigDict(strict=True, extra='forbid'))
class FaceCandidate(TypedDict):
    studentId: str
    similarity: Score | None


@with_config(ConfigDict(strict=True, extra='forbid'))
class RecognizedFace(TypedDict):
    faceId: Annotated[str, Field(min_length=1)]
    box: FaceBox
    decision: Literal['MATCH_CANDIDATE', 'UNCERTAIN', 'UNKNOWN', 'LOW_QUALITY']
    qualityReasons: list[str]
    candidates: Annotated[list[FaceCandidate], Field(max_length=3)]


@with_config(ConfigDict(strict=True, extra='forbid'))
class RecognitionResult(TypedDict):
    faces: Annotated[list[RecognizedFace], Field(max_length=30)]
    modelVersion: Version
    thresholdVersion: Version
    provider: NotRequired[Provider]
    fallback: NotRequired[bool]


@with_config(ConfigDict(strict=True, extra='forbid'))
class FaceObservation(TypedDict):
    count: Annotated[int, Field(ge=0, le=30)]
    boxes: Annotated[list[FaceBox], Field(max_length=30)]
    provider: NotRequired[Provider]


@with_config(ConfigDict(strict=True, extra='forbid'))
class PoseResult(TypedDict):
    provider: Literal['cares']
    schema: Literal['provider-keypoints-v1']
    width: Annotated[int, Field(gt=0)]
    height: Annotated[int, Field(gt=0)]
    keypoints: Keypoints
    events: Annotated[list[object], Field(max_length=0)]


@with_config(ConfigDict(strict=True, extra='forbid'))
class PoseJoint(TypedDict):
    x: Unit
    y: Unit
    score: Unit


@with_config(ConfigDict(strict=True, extra='forbid'))
class PersonPose(TypedDict):
    keypoints: Annotated[list[PoseJoint | None], Field(min_length=17, max_length=17)]


@with_config(ConfigDict(strict=True, extra='forbid'))
class RtmPoseResult(TypedDict):
    provider: Literal['rtmpose']
    schema: Literal['coco17-normalized-v1']
    width: Annotated[int, Field(gt=0)]
    height: Annotated[int, Field(gt=0)]
    people: Annotated[list[PersonPose], Field(max_length=16)]
    events: Annotated[list[object], Field(max_length=0)]


ClassroomPoseResult = Annotated[PoseResult | RtmPoseResult, Field(discriminator='provider')]


@with_config(ConfigDict(strict=True, extra='forbid'))
class FrameResult(FaceObservation):
    pose: PoseResult | None


class VisionContractError(RuntimeError):
    """A provider violated the adapter response contract, not a user input error."""


T = TypeVar('T')


@lru_cache(maxsize=None)
def _adapter(schema):
    return TypeAdapter(schema)


def validate_result(schema: type[T], value: object) -> T:
    try:
        result = _adapter(schema).validate_python(value)
    except ValidationError:
        # ValidationError text can include face templates. Never forward it or the input.
        raise VisionContractError('The visual provider returned an invalid response. Try again or use manual attendance.') from None
    if schema is CaptureCheckResult and result['accepted'] != (not result['reasons']):
        raise VisionContractError('The visual provider returned an inconsistent capture check.')
    if schema is FrameResult and result['count'] != len(result['boxes']):
        raise VisionContractError('The visual provider returned an inconsistent face count.')
    return cast(T, result)
