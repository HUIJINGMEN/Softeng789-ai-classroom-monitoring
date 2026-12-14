from contextlib import ExitStack, asynccontextmanager

from fastapi import FastAPI
from starlette.formparsers import MultiPartParser
from starlette.responses import JSONResponse

from app.health import router as health_router
from app.legacy_api.face_enrollment_routes import router as legacy_face_enrollment_router
from app.legacy_api.person_detection_routes import router as legacy_person_detection_router
from app.security import AdapterSecurityMiddleware
from app.text_ai.api.admin_assistant import router as admin_assistant_router
from app.text_ai.api.payment_message import router as payment_message_router
from app.text_ai.api.report_summary import router as report_summary_router
from app.text_ai.dependencies import (
    close_admin_assistant_planner,
    close_feedback_summary_generator,
    close_payment_message_generator,
)
from app.vision_ai.cares.tcp_transport import CaresProtocolError, CaresRejected, CaresUnavailable
from app.vision_ai.contracts import VisionContractError
from app.vision_ai.http_boundary import VisionBoundary
from app.vision_ai.private_api.actions.routes import router as action_router
from app.vision_ai.private_api.scene.routes import router as scene_router
from app.vision_ai.routes import router as vision_router


@asynccontextmanager
async def lifespan(_: FastAPI):
    """Release cached provider clients even when the application exits with an error."""
    with ExitStack() as cleanup:
        for close in (close_payment_message_generator, close_feedback_summary_generator, close_admin_assistant_planner):
            cleanup.callback(close)
        yield


app = FastAPI(
    title="ClassLens AI Adapter",
    description=(
        "ClassLens adapter for private text and visual inference, with legacy compatibility routes."
    ),
    version="0.2.0",
    lifespan=lifespan,
)
app.add_middleware(AdapterSecurityMiddleware)


@app.exception_handler(VisionContractError)
async def vision_contract_error(_, exc):
    return JSONResponse({'detail': str(exc)}, status_code=502, headers={'Cache-Control': 'no-store'})


@app.exception_handler(CaresUnavailable)
async def cares_unavailable(_, exc):
    return JSONResponse({'detail': str(exc)}, status_code=503, headers={'Cache-Control': 'no-store'})


@app.exception_handler(CaresProtocolError)
@app.exception_handler(CaresRejected)
async def cares_invalid_response(_, exc):
    return JSONResponse({'detail': str(exc)}, status_code=502, headers={'Cache-Control': 'no-store'})

app.include_router(health_router)
app.include_router(report_summary_router)
app.include_router(payment_message_router)
app.include_router(admin_assistant_router)
app.include_router(vision_router)
app.include_router(action_router)
app.include_router(scene_router)
app.include_router(legacy_person_detection_router)
app.include_router(legacy_face_enrollment_router)
MultiPartParser.spool_max_size = 9 * 1024 * 1024
app.add_middleware(VisionBoundary)
