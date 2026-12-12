package dev.boonya.libertycontrol.protocol

internal sealed interface A3957ModeTransitionPlan {
    enum class Rejected : A3957ModeTransitionPlan {
        WRONG_LENGTH,
        UNSUPPORTED_ENCODING,
        WIND_DETECTION_ACTIVE,
        OPAQUE_SENSITIVITY,
    }

    data object NoOp : A3957ModeTransitionPlan

    /** Experimental offline data only; not a command or a device-safe payload. */
    class OfflineCandidate internal constructor(
        val from: A3957Ambient,
        val to: A3957Ambient,
        private val bytes: ByteArray,
    ) : A3957ModeTransitionPlan {
        fun copyBlock(): ByteArray = bytes.copyOf()
    }
}

/**
 * Models a selector-only edit to an already validated A3957 observation.
 * Does not establish device identity, session, freshness, or write safety.
 * Not used by any live path.
 */
internal fun planOfflineA3957ModeTransition(
    observation: ByteArray,
    target: A3957Ambient,
): A3957ModeTransitionPlan {
    if (observation.size != 7) return A3957ModeTransitionPlan.Rejected.WRONG_LENGTH
    val copy = observation.copyOf()
    val decoded = decodeModeObservation(copy)
        ?: return A3957ModeTransitionPlan.Rejected.UNSUPPORTED_ENCODING
    if (decoded.windDetected) return A3957ModeTransitionPlan.Rejected.WIND_DETECTION_ACTIVE
    // Zero is a deliberately narrow synthetic fixture baseline, not a known safe device value.
    if (decoded.opaqueSensitivity != 0) return A3957ModeTransitionPlan.Rejected.OPAQUE_SENSITIVITY
    if (decoded.ambient == target) return A3957ModeTransitionPlan.NoOp

    copy[0] = when (target) {
        A3957Ambient.ANC -> 0
        A3957Ambient.TRANSPARENCY -> 1
        A3957Ambient.NORMAL -> 2
    }
    return A3957ModeTransitionPlan.OfflineCandidate(decoded.ambient, target, copy)
}
