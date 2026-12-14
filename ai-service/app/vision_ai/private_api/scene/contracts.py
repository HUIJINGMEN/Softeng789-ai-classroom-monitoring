"""The local model describes visible evidence; only the adapter sets review metadata."""
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

ObservationText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=280)]
FrameNumber = Literal[1, 2, 3, 4]
FRAME_SELECTION = (0, 2, 5, 7)


class Observation(BaseModel):
    model_config = ConfigDict(strict=True, extra='forbid')
    frames: Annotated[list[FrameNumber], Field(min_length=1, max_length=len(FRAME_SELECTION))]
    detail: ObservationText

    @field_validator('frames')
    @classmethod
    def ordered_unique(cls, value):
        if value != sorted(set(value)):
            raise ValueError('Frame numbers must be unique and ordered.')
        return value


class SceneNotes(BaseModel):
    model_config = ConfigDict(strict=True, extra='forbid')
    summary: ObservationText
    observations: Annotated[list[Observation], Field(max_length=4)]


FrameText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)]


class FrameDescription(BaseModel):
    model_config = ConfigDict(strict=True, extra='forbid')
    detail: FrameText


def sampled_scene_notes(details: list[str]) -> SceneNotes:
    return SceneNotes(
        summary='Four frames sampled in time order. Review the observations below; what happened between samples is not shown.',
        observations=[Observation(frames=[index], detail=detail) for index, detail in enumerate(details, 1)],
    )


class SceneDescription(BaseModel):
    model_config = ConfigDict(strict=True, extra='forbid')
    provider: Literal['ollama']
    model: str
    modelDigest: Annotated[str, StringConstraints(pattern=r'^[a-f0-9]{64}$')]
    scope: Literal['sampled_frames']
    sampledFrames: Literal[4]
    requiresReview: Literal[True]
    description: SceneNotes
