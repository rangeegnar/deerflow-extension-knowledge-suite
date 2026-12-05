"""Bounded administrator diagnostics for saved models."""

import json
import os

from . import _key
from ._payloads import approved_model_origin, model_endpoint_origin, reject_managed_provider
from ._validation import _display_text, _identity, _numeric

_MAX_INPUT = 4096
_MAX_SAMPLES = 12
_MAX_TOTAL_INPUT = 16_384
_MODELS = {"KnowledgeQA", "Embedding", "Rerank"}


def _input_text(value):
    if not isinstance(value, str) or not value.strip():
        raise ValueError("Model debugging requires bounded text")
    try:
        size = len(value.encode("utf-8"))
    except UnicodeEncodeError:
        raise ValueError("Invalid model debug text") from None
    if size > _MAX_INPUT or any((ord(c) < 32 and c not in "\t\n\r") or 127 <= ord(c) <= 159 for c in value):
        raise ValueError("Model debugging requires bounded text")
    return size


def _debug_input(input, documents, options):
    size = _input_text(input)
    documents = [] if documents is None else documents
    if not isinstance(documents, list) or len(documents) > _MAX_SAMPLES:
        raise ValueError("Too many model debug samples")
    size += sum(_input_text(document) for document in documents)
    if size > _MAX_TOTAL_INPUT:
        raise ValueError("Model debug samples exceed limit")
    options = {} if options is None else options
    limits = {"max_tokens": (int, 1, 1024), "temperature": (float, 0, 2), "top_p": (float, 0.000001, 1)}
    if not isinstance(options, dict) or not options.keys() <= (set(limits) | {"similarity"}):
        raise ValueError("Unsupported model debug option")
    for field, value in options.items():
        if field == "similarity":
            if type(value) is not bool:
                raise ValueError("Invalid model debug option")
        elif not _numeric(value, *limits[field]):
            raise ValueError("Invalid model debug option")
    return documents, options


def _scores(rows, score_key, count):
    if not isinstance(rows, list):
        raise RuntimeError("Invalid ranked provider result")
    result, seen = [], set()
    for row in rows[: _MAX_SAMPLES * 2]:
        if not isinstance(row, dict):
            continue
        index, score = row.get("index"), row.get(score_key)
        if not _numeric(index, int, 0, count - 1) or index in seen or not _numeric(score, float, -1e12, 1e12):
            continue
        seen.add(index)
        result.append({"index": index, "score": score})
    return result


class ModelDiagnostics:
    async def _read_saved_model_type(self, model, *, require_operator_origin):
        # Recheck the stored, authorized model immediately before a paid
        # debug call. No request field can override its endpoint or provider.
        current = await self.execute("models_get", model=model)
        model_type = current.get("type")
        if (
            current.get("id") != model
            or str(current.get("tenant_id")) != self._tenant
            or current.get("status") != "active"
            or current.get("is_builtin") is not False
            or not isinstance(model_type, str)
            or model_type not in _MODELS
            or current.get("source") != "remote"
            or current.get("configuration_editable") is False
        ):
            raise PermissionError("Saved model is not eligible for debugging")
        params = current.get("parameters")
        if not isinstance(params, dict):
            raise ValueError("Saved model endpoint is unavailable")
        reject_managed_provider(params.get("provider"))
        if require_operator_origin or os.getenv("KNOWLEDGE_PLATFORM_MODEL_ORIGINS", "").strip():
            approved_model_origin(params.get("base_url"))
        else:
            model_endpoint_origin(params.get("base_url"))
        return model_type

    async def test_saved_model(self, model):
        model = _identity(model)
        model_type = await self._read_saved_model_type(model, require_operator_origin=False)
        # WeKnora resolves the actual stored settings and credentials itself.
        # The browser cannot override the endpoint, provider, or sample text.
        sample = "Reply with exactly OK." if model_type == "KnowledgeQA" else "Connection test."
        documents = ["Connection test sample."] if model_type == "Rerank" else []
        options = {"max_tokens": 16} if model_type == "KnowledgeQA" else {}
        data = await self._native_model_debug(model, sample, documents, options)
        output = {"available": data["ok"]}
        if model_type == "Embedding" and data["ok"]:
            observed = data.get("observations")
            dimension = observed.get("dimension") if isinstance(observed, dict) else None
            if _numeric(dimension, int, 1, 65_536):
                output["dimension"] = dimension
        return output

    async def _native_model_debug(self, model, sample, documents, options):
        result = await self._wire(
            "POST",
            f"/api/v1/models/{model}/debug",
            mode="manage",
            form={"input": sample, "documents": json.dumps(documents), "options": json.dumps(options)},
        )
        data = result.get("data")
        if not isinstance(data, dict) or type(data.get("ok")) is not bool:
            raise RuntimeError("Invalid model debug result")
        return data

    async def debug_model(self, model, *, confirm_cost, input, documents=None, options=None):
        model = _identity(model)
        if confirm_cost is not True:
            raise ValueError("Confirm that model debugging may incur a charge")
        documents, options = _debug_input(input, documents, options)
        model_type = await self._read_saved_model_type(model, require_operator_origin=True)
        similarity = options.get("similarity", False)
        if model_type == "KnowledgeQA":
            if documents or "similarity" in options:
                raise ValueError("Text model debugging accepts only the prompt")
            options = {"max_tokens": 256, **options}
        elif model_type == "Embedding":
            if options.keys() - {"similarity"} or bool(documents) != similarity:
                raise ValueError("Embedding comparison requires explicitly selected text samples")
        elif not documents or options:
            raise ValueError("Reranking requires text samples and does not accept options")
        key = _key(self._write_ref)
        read = os.getenv(self._read_ref, "") if self._read_ref else ""
        secrets = (key, read)
        if any(secret and any(secret in text for text in [input, *documents]) for secret in secrets):
            raise ValueError("Do not send service credentials as model debugging text")
        data = await self._native_model_debug(model, input, documents, options)
        output = {"ok": data["ok"], "model_type": model_type}
        if _numeric(data.get("elapsed_ms"), int, 0, 86_400_000):
            output["elapsed_ms"] = data["elapsed_ms"]
        if not data["ok"]:
            return output  # Never echo native diagnostics or response/error bodies.
        raw = data.get("raw_response")
        observed = data.get("observations")
        if model_type == "KnowledgeQA":
            if not isinstance(raw, dict) or not isinstance(raw.get("content"), str):
                raise RuntimeError("Invalid text model output")
            output["text"] = _display_text(raw["content"], secrets, 16_000)
        elif model_type == "Rerank":
            output["scores"] = _scores(raw, "relevance_score", len(documents))
        else:
            dimension = observed.get("dimension") if isinstance(observed, dict) else None
            if _numeric(dimension, int, 1, 65_536):
                output["dimension"] = dimension
            if similarity:
                if not isinstance(raw, dict):
                    raise RuntimeError("Invalid embedding comparison")
                output["scores"] = _scores(raw.get("results"), "similarity", len(documents))
        return output
