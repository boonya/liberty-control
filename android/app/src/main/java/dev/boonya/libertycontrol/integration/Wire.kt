package dev.boonya.libertycontrol.integration

import dev.boonya.libertycontrol.bluetooth.AdapterAccess
import dev.boonya.libertycontrol.bluetooth.BondedCandidate
import dev.boonya.libertycontrol.bluetooth.CandidateId
import dev.boonya.libertycontrol.protocol.A3957ModeComparison

internal enum class Permission(val wire: String) {
    UNKNOWN("unknown"), GRANTED("granted"), DENIED("denied"), BLOCKED("blocked");
}
internal enum class Phase(val wire: String) {
    IDLE("idle"), CONNECTING("connecting"), VALIDATING("validating"), READY("ready"), READ_ONLY_OBSERVED("readOnlyObserved"), DISCONNECTING("disconnecting");
}
internal enum class Operation(val wire: String) {
    LIST("list"), CONNECT("connect"), CONNECT_READ_ONLY("connectReadOnly"), DISCONNECT("disconnect"), REFRESH("refresh"), MONITOR("monitor"), SDP("sdp"),
    RFCOMM_PROBE("rfcommProbe"), A3957_STATE_PROBE("a3957StateProbe"),
    A3957_PASSIVE_PROBE("a3957PassiveProbe");
}
internal enum class Capability(val wire: String) {
    UNKNOWN("unknown"), SUPPORTED("supported"), UNSUPPORTED("unsupported");
}
internal enum class Ambient(val wire: String) {
    NORMAL("normal"), ANC("anc"), TRANSPARENCY("transparency");
}
internal data class BluetoothDto(
    val permission: Permission = Permission.UNKNOWN,
    val adapter: AdapterAccess = AdapterAccess.UNKNOWN,
)
internal data class BridgeError(val code: String, val operation: Operation)
internal data class ChannelDto(
    val phase: Phase = Phase.IDLE,
    val candidateId: CandidateId? = null,
    val error: BridgeError? = null,
    val deviceName: String? = null,
)
internal data class ProfileDto(val validatedAtMs: Long, val model: String = "A3957")
internal data class Observed<T>(val value: T, val observedAtMs: Long)
internal sealed interface BatteryReadingDto {
    val value: Int
    data class Percent(override val value: Int) : BatteryReadingDto
    data class Steps(override val value: Int, val max: Int) : BatteryReadingDto
}
internal data class BatteryDto(
    val left: BatteryReadingDto?, val right: BatteryReadingDto?, val case: BatteryReadingDto?,
)
@JvmInline
internal value class HostId(val value: String)
internal data class HostDto(val id: HostId, val label: String?, val connected: Boolean? = null, val thisPhone: Boolean = false)
internal data class MultipointDto(
    val capability: Capability = Capability.UNKNOWN,
    val enabled: Observed<Boolean>? = null,
    val hostsCapability: Capability = Capability.UNKNOWN,
    val hosts: Observed<List<HostDto>>? = null,
)
internal sealed interface ModeDiagnostic {
    object BaselineSaved : ModeDiagnostic
    object NoNewerFrame : ModeDiagnostic
    data class Summary(val comparison: A3957ModeComparison) : ModeDiagnostic
}

internal enum class ModeAction { CAPTURE, COMPARE, CLEAR }

internal data class Snapshot(
    val ownerEpoch: String,
    val generation: Long = 0,
    val revision: Long = 0,
    val bluetooth: BluetoothDto = BluetoothDto(),
    val channel: ChannelDto = ChannelDto(),
    val profile: ProfileDto? = null,
    val battery: Observed<BatteryDto>? = null,
    val ambient: Observed<Ambient>? = null,
    val multipoint: MultipointDto = MultipointDto(),
    val modeDiagnostic: ModeDiagnostic? = null,
    val modeIoBusy: Boolean = false,
    val awaitingMode: Ambient? = null,
)
internal data class BondedList(
    val ownerEpoch: String, val generation: Long, val candidates: List<BondedCandidate>,
    val history: List<CandidateId> = emptyList(),
)
internal data class RememberedSelection(
    val ownerEpoch: String, val generation: Long, val candidateId: CandidateId?,
)
internal sealed interface ResultDto<out T> {
    data class Ok<T>(val value: T) : ResultDto<T>
    data class Failed(val error: BridgeError) : ResultDto<Nothing>
}
