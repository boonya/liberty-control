package dev.boonya.libertycontrol.transport

internal enum class TransportError(val wireCode: String) {
    PERMISSION_DENIED("permissionDenied"),
    ADAPTER_UNAVAILABLE("adapterUnavailable"),
    ADAPTER_OFF("adapterOff"),
    CANDIDATE_NOT_FOUND("candidateNotFound"),
    BUSY("busy"),
    NOT_READY("notReady"),
    CANCELLED("cancelled"),
    TRANSPORT_LOST("transportLost"),
    TRANSPORT_FAILURE("transportFailure"),
    PROFILE_UNVERIFIED("profileUnverified"),
    INTERNAL("internal"),
}

// Platform exception messages may contain device details. Never carry them into this error.
internal class TransportFailure(val code: TransportError) : Exception(code.wireCode)
