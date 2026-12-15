#!/usr/bin/env python3
"""Formal SMT-LIB2 invariant verifier for Vitals using Z3.

Zero external Python dependencies: shells out to the installed `z3` binary
(`/opt/homebrew/bin/z3` or `z3` in PATH) and proves each safety/equivalence
property by refuting its negation (expecting `unsat`).

Exits 0 iff every formal proof returns `unsat`; exits non-zero with a concrete
counterexample model if any invariant is violated or Z3 fails.
"""

from __future__ import annotations

import ipaddress
import os
import shutil
import subprocess
import sys
import time
from dataclasses import dataclass
from typing import List, Tuple


@dataclass
class ProofResult:
    name: str
    logic: str
    status: str
    elapsed_ms: float
    detail: str = ""


def find_z3_binary() -> str:
    for candidate in (shutil.which("z3"), "/opt/homebrew/bin/z3", "/usr/local/bin/z3"):
        if candidate and os.path.isfile(candidate) and os.access(candidate, os.X_OK):
            return candidate
    raise RuntimeError("z3 binary not found in PATH or /opt/homebrew/bin/z3")


def run_z3_unsat_proof(z3_bin: str, name: str, logic: str, smt2: str) -> ProofResult:
    full_script = f"(set-logic {logic})\n{smt2}\n(check-sat)\n"
    t0 = time.monotonic()
    proc = subprocess.run(
        [z3_bin, "-in", "-smt2"],
        input=full_script,
        text=True,
        capture_output=True,
        timeout=60,
        check=False,
    )
    elapsed_ms = (time.monotonic() - t0) * 1000.0
    lines = [ln.strip() for ln in proc.stdout.splitlines() if ln.strip()]
    if proc.returncode != 0 or not lines:
        detail = (proc.stderr or proc.stdout or f"exit={proc.returncode}").strip()
        return ProofResult(name, logic, "error", elapsed_ms, detail)
    verdict = lines[0]
    if verdict == "unsat":
        return ProofResult(name, logic, "unsat", elapsed_ms)
    if verdict == "sat":
        # Re-run with (get-model) to print concrete counterexample.
        model_proc = subprocess.run(
            [z3_bin, "-in", "-smt2"],
            input=f"(set-logic {logic})\n{smt2}\n(check-sat)\n(get-model)\n",
            text=True,
            capture_output=True,
            timeout=60,
            check=False,
        )
        return ProofResult(name, logic, "sat", elapsed_ms, model_proc.stdout.strip())
    return ProofResult(name, logic, verdict, elapsed_ms, (proc.stdout + "\n" + proc.stderr).strip())


def bv_hex(value: int, bits: int) -> str:
    width = bits // 4
    return f"#x{value:0{width}x}"


def cidr_v4_expr(var: str, cidr: str) -> str:
    net = ipaddress.IPv4Network(cidr, strict=True)
    net_int = int(net.network_address)
    mask_int = int(net.netmask)
    return f"(= (bvand {var} {bv_hex(mask_int, 32)}) {bv_hex(net_int, 32)})"


def cidr_v6_expr(var: str, cidr: str) -> str:
    net = ipaddress.IPv6Network(cidr, strict=True)
    net_int = int(net.network_address)
    mask_int = int(net.netmask)
    return f"(= (bvand {var} {bv_hex(mask_int, 128)}) {bv_hex(net_int, 128)})"


def netguard_smt2_prelude() -> str:
    # Exact independent RFC 6890 / IANA special-use prefix specification
    # matching internal/netguard/fuzz_netguard_test.go:13-45.
    v4_cidrs = [
        "0.0.0.0/8",
        "10.0.0.0/8",
        "100.64.0.0/10",
        "127.0.0.0/8",
        "169.254.0.0/16",
        "172.16.0.0/12",
        "192.0.0.0/24",
        "192.0.2.0/24",
        "192.31.196.0/24",
        "192.52.193.0/24",
        "192.88.99.0/24",
        "192.168.0.0/16",
        "192.175.48.0/24",
        "198.18.0.0/15",
        "198.51.100.0/24",
        "203.0.113.0/24",
        "224.0.0.0/4",
        "240.0.0.0/4",
    ]
    v6_cidrs = [
        "::/8",
        "100::/64",
        "2001::/23",
        "2001:db8::/32",
        "2002::/16",
        "3fff::/20",
        "5f00::/16",
        "fc00::/7",
        "fe80::/10",
        "fec0::/10",
        "ff00::/8",
    ]
    v4_blocked_clauses = "\n    ".join(cidr_v4_expr("ip", c) for c in v4_cidrs)
    v6_blocked_clauses = "\n    ".join(cidr_v6_expr("ip", c) for c in v6_cidrs)

    # Exact bit-level transcription of internal/netguard/netguard.go:8-38.
    return f"""
; --- Implementation model: internal/netguard/netguard.go ---
(define-fun ng_is_allowed_v4 ((ip (_ BitVec 32))) Bool
  (let ((a ((_ extract 31 24) ip))
        (b1 ((_ extract 23 16) ip))
        (b2 ((_ extract 15 8) ip))
        (c ((_ extract 23 8) ip)))
    (and
      (distinct a #x00)
      (distinct a #x0a)
      (distinct a #x7f)
      (bvult a #xe0)
      (not (and (= a #x64) (= (bvand b1 #xc0) #x40)))
      (not (and (= a #xa9) (= b1 #xfe)))
      (not (and (= a #xac) (= (bvand b1 #xf0) #x10)))
      (not (and (= a #xc0)
                (or (= b1 #xa8)
                    (= c #x0000)
                    (= c #x0002)
                    (= c #x1fc4)
                    (= c #x34c1)
                    (= c #x5863)
                    (= c #xaf30))))
      (not (and (= a #xc6)
                (or (= (bvand b1 #xfe) #x12)
                    (and (= b1 #x33) (= b2 #x64)))))
      (not (and (= a #xcb) (= b1 #x00) (= b2 #x71))))))

(define-fun ng_is_allowed_v6_core ((ip (_ BitVec 128))) Bool
  (let ((a  ((_ extract 127 120) ip))
        (b1 ((_ extract 119 112) ip))
        (b2 ((_ extract 111 104) ip))
        (b3 ((_ extract 103 96) ip))
        (b4 ((_ extract 95 88) ip))
        (b5 ((_ extract 87 80) ip))
        (b6 ((_ extract 79 72) ip))
        (b7 ((_ extract 71 64) ip)))
    (and
      (distinct a #x00)
      (distinct a #xfc)
      (distinct a #xfd)
      (distinct a #xff)
      (not (and (= a #x01) (= b1 #x00)
                (= (bvor b2 (bvor b3 (bvor b4 (bvor b5 (bvor b6 b7))))) #x00)))
      (not (and (= a #x20)
                (or (and (= b1 #x01)
                         (or (= (bvand b2 #xfe) #x00)
                             (and (= b2 #x0d) (= b3 #xb8))))
                    (= b1 #x02))))
      (not (and (= a #x3f) (= b1 #xff) (= (bvand b2 #xf0) #x00)))
      (not (and (= a #x5f) (= b1 #x00)))
      (not (and (= a #xfe) (distinct (bvand b1 #x80) #x00))))))

(define-fun is_v4_mapped_v6 ((ip (_ BitVec 128))) Bool
  (= ((_ extract 127 32) ip) #x00000000000000000000ffff))

(define-fun ng_is_allowed_v6 ((ip (_ BitVec 128))) Bool
  (ite (is_v4_mapped_v6 ip)
       (ng_is_allowed_v4 ((_ extract 31 0) ip))
       (ng_is_allowed_v6_core ip)))

; --- Independent RFC 6890 CIDR specification ---
(define-fun rfc6890_blocked_v4 ((ip (_ BitVec 32))) Bool
  (or
    {v4_blocked_clauses}))

(define-fun rfc6890_blocked_v6_unmapped ((ip (_ BitVec 128))) Bool
  (or
    {v6_blocked_clauses}))

(define-fun rfc6890_allowed_v6 ((ip (_ BitVec 128))) Bool
  (ite (is_v4_mapped_v6 ip)
       (not (rfc6890_blocked_v4 ((_ extract 31 0) ip)))
       (not (rfc6890_blocked_v6_unmapped ip))))
"""


def build_proof_suite() -> List[Tuple[str, str, str]]:
    ng_prelude = netguard_smt2_prelude()

    public_v4_checks = "\n  ".join(
        f"(ng_is_allowed_v4 {bv_hex(int(ipaddress.IPv4Address(ip)), 32)})"
        for ip in ("1.1.1.1", "8.8.8.8", "93.184.216.34", "100.128.0.1", "172.32.0.1")
    )
    public_v6_checks = "\n  ".join(
        f"(ng_is_allowed_v6 {bv_hex(int(ipaddress.IPv6Address(ip)), 128)})"
        for ip in ("2606:4700::1", "2001:4860:4860::8888", "::ffff:1.1.1.1", "::ffff:8.8.8.8")
    )
    blocked_v4_checks = "\n  ".join(
        f"(not (ng_is_allowed_v4 {bv_hex(int(ipaddress.IPv4Address(ip)), 32)}))"
        for ip in ("0.0.0.0", "10.0.0.1", "100.100.100.200", "127.0.0.1", "169.254.169.254", "192.168.1.1", "224.0.0.1")
    )
    blocked_v6_checks = "\n  ".join(
        f"(not (ng_is_allowed_v6 {bv_hex(int(ipaddress.IPv6Address(ip)), 128)}))"
        for ip in ("::", "::1", "::ffff:127.0.0.1", "::ffff:169.254.169.254", "fd00:ec2::254", "fe80::1", "ff02::1")
    )

    proofs: List[Tuple[str, str, str]] = [
        # 1a. Exhaustive 2^32 IPv4 equivalence between netguard and RFC 6890.
        (
            "netguard.ipv4_rfc6890_equivalence_all_2p32",
            "QF_BV",
            ng_prelude
            + """
(declare-const ip4 (_ BitVec 32))
(assert (distinct (ng_is_allowed_v4 ip4) (not (rfc6890_blocked_v4 ip4))))
""",
        ),
        # 1b. Exhaustive 2^128 IPv6 + IPv4-mapped IPv6 equivalence between netguard and RFC 6890.
        (
            "netguard.ipv6_and_mapped_rfc6890_equivalence_all_2p128",
            "QF_BV",
            ng_prelude
            + """
(declare-const ip6 (_ BitVec 128))
(assert (distinct (ng_is_allowed_v6 ip6) (rfc6890_allowed_v6 ip6)))
""",
        ),
        # 1c. Explicit IPv4-mapped IPv6 (::ffff:0:0/96) projection equivalence over all 2^32 IPv4s.
        (
            "netguard.ipv4_mapped_ipv6_projection_all_2p32",
            "QF_BV",
            ng_prelude
            + """
(declare-const ip4 (_ BitVec 32))
(define-fun mapped () (_ BitVec 128) (concat #x00000000000000000000ffff ip4))
(assert (distinct (ng_is_allowed_v6 mapped) (ng_is_allowed_v4 ip4)))
""",
        ),
        # 1d. Global public IPs never falsely blocked; metadata/loopback/private IPs always blocked.
        (
            "netguard.public_allow_and_private_deny_witnesses",
            "QF_BV",
            ng_prelude
            + f"""
(assert (not (and
  {public_v4_checks}
  {public_v6_checks}
  {blocked_v4_checks}
  {blocked_v6_checks}
)))
""",
        ),
        # 2a. Alert rule ratio normalization & strict hysteresis deadband (alert_rules.go:231, 717).
        (
            "alert_rules.hysteresis_strict_deadband_and_disjoint_fire_recover",
            "QF_LRA",
            """
(define-fun min_r ((x Real) (y Real)) Real (ite (<= x y) x y))
(define-fun max_r ((x Real) (y Real)) Real (ite (>= x y) x y))

; normalizeAlertRule (alert_rules.go:231): min(1.0, raw <= 0 ? 0.7 : raw)
(define-fun norm_ratio ((raw Real)) Real
  (min_r 1.0 (ite (<= raw 0.0) (/ 7.0 10.0) raw)))

; sfEnsureRuleEvalCacheLocked (alert_rules.go:717): max(0.0, min(ratio/2, 1-ratio))
(define-fun recover_ratio ((ratio Real)) Real
  (max_r 0.0 (min_r (/ ratio 2.0) (- 1.0 ratio))))

(declare-const raw Real)
(declare-const ratio Real)
(declare-const obs Real)

; Check universal violation: either normalized ratio leaves (0, 1],
; or for some valid ratio in (0, 1], recoverRatio violates 0 <= recoverRatio < ratio,
; or some observation obs in [0, 1] simultaneously fires (obs > ratio) and recovers (obs <= recoverRatio).
(assert (or
  (not (and (> (norm_ratio raw) 0.0) (<= (norm_ratio raw) 1.0)))
  (and (> ratio 0.0) (<= ratio 1.0)
       (or (< (recover_ratio ratio) 0.0)
           (>= (recover_ratio ratio) ratio)))
  (and (> ratio 0.0) (<= ratio 1.0)
       (>= obs 0.0) (<= obs 1.0)
       (> obs ratio)
       (<= obs (recover_ratio ratio)))))
""",
        ),
        # 2b. matchOAuthEmail security policy (oauth.go:437-461).
        (
            "oauth.matchOAuthEmail_verified_and_domain_security_policy",
            "QF_UF",
            """
; Models matchOAuthEmail(identity, allowedEmails, allowedDomains, requireVerified)
; across primary email candidate and optional verified secondary email candidate.
(declare-const has_primary Bool)
(declare-const primary_verified Bool)
(declare-const primary_email_hit Bool)
(declare-const primary_domain_hit Bool)

(declare-const has_verified_secondary Bool)
(declare-const secondary_email_hit Bool)
(declare-const secondary_domain_hit Bool)

(declare-const require_verified Bool)

; Exact decision predicate from internal/server/oauth.go:455:
;   (emailHit && (!requireVerified || verified)) || (domainHit && verified)
(define-fun primary_grants () Bool
  (and has_primary
       (or (and primary_email_hit (or (not require_verified) primary_verified))
           (and primary_domain_hit primary_verified))))

; VerifiedEmails entries always have verified=true (oauth.go:444).
(define-fun secondary_grants () Bool
  (and has_verified_secondary
       (or secondary_email_hit secondary_domain_hit)))

(define-fun access_granted () Bool
  (or primary_grants secondary_grants))

(define-fun any_verified () Bool
  (or (and has_primary primary_verified) has_verified_secondary))

; Refute ANY violation of three mandatory security laws:
;   Law 1: require_verified && !any_verified => NEVER grants access.
;   Law 2: Even when !require_verified, domain allowlist NEVER grants access to an unverified email.
;   Law 3: Empty candidate set (!has_primary && !has_verified_secondary) NEVER grants access.
(assert (or
  (and require_verified (not any_verified) access_granted)
  (and (not any_verified) (not primary_email_hit) access_granted)
  (and (not has_primary) (not has_verified_secondary) access_granted)))
""",
        ),
        # 3. Docker updater recreate + rollback bounded reachability (docker_managed.go:250-313, 380-400).
        (
            "docker_updater.rollback_reachability_and_no_double_stop",
            "QF_LIA",
            """
; Bounded transition model of RunDockerRecreateHelper + rollbackCreatedContainer
; (internal/updater/docker_managed.go:250-313, 380-400).
;
; Failure point fail_step in {-1, 0, 1, 2, 3, 4, 5, 6, 7}:
;   -1: all steps succeed (happy path -> new_healthy)
;    0: ContainerCreate fails (returns before defer rollback)
;    1: ImageInspect / connectNetworks(false) fails (partial non-IPAM attach)
;    2: ContainerStop(old) fails (old stays running; oldStopped stays false)
;    3: connectNetworks(true) fails (partial IPAM attach; old is stopped)
;    4: ContainerRename(old -> prev) fails
;    5: ContainerRename(new -> original) fails
;    6: ContainerStart(new) fails
;    7: waitReplacementContainerReady(new) fails (new may have started then exited/unhealthy)
(declare-const fail_step Int)
(assert (and (>= fail_step (- 1)) (<= fail_step 7)))

(declare-const n_non_ipam Int)
(declare-const n_ipam Int)
(declare-const partial_non_ipam Int)
(declare-const partial_ipam Int)
(assert (and (>= n_non_ipam 0) (>= n_ipam 0)))
(assert (and (>= partial_non_ipam 0) (<= partial_non_ipam n_non_ipam)))
(assert (and (>= partial_ipam 0) (<= partial_ipam n_ipam)))

; Helper: did step k succeed? (succeeds iff fail_step == -1 or k < fail_step)
(define-fun ok ((k Int)) Bool (or (= fail_step (- 1)) (< k fail_step)))

; Forward execution state reached at the moment forward path ends (before rollback/cleanup):
(define-fun new_exists_fwd () Bool (ok 0))
(define-fun attached_non_fwd () Int
  (ite (ok 1) n_non_ipam (ite (= fail_step 1) partial_non_ipam 0)))
(define-fun old_stopped_fwd () Bool (ok 2))
(define-fun old_running_fwd () Bool (not old_stopped_fwd))
(define-fun attached_ipam_fwd () Int
  (ite (ok 3) n_ipam (ite (= fail_step 3) partial_ipam 0)))
(define-fun old_renamed_fwd () Bool (ok 4))
(define-fun old_has_orig_name_fwd () Bool (not old_renamed_fwd))
(define-fun new_has_orig_name_fwd () Bool (ok 5))
(define-fun new_running_fwd () Bool (ok 6))
(define-fun new_healthy_fwd () Bool (ok 7))

; Rollback runs iff ContainerCreate succeeded (ok 0) and any step 1..7 failed (not (ok 7)).
(define-fun do_rollback () Bool (and new_exists_fwd (not new_healthy_fwd)))

; Inside rollbackCreatedContainer (docker_managed.go:387-399):
;   1. Disconnect all connected networks (non-IPAM + IPAM) from created container
;   2. ContainerRemove(created, Force=true) -> removes new, frees originalName if held
;   3. If oldRenamed: ContainerRename(old, originalName)  [REQUIRES not new_has_orig_name_after_rm!]
;   4. If oldRenamed || oldStopped: ContainerStart(old)
(define-fun new_exists_after_rm () Bool (ite do_rollback false new_exists_fwd))
(define-fun new_running_after_rm () Bool (ite do_rollback false new_running_fwd))
(define-fun new_has_orig_name_after_rm () Bool (ite do_rollback false new_has_orig_name_fwd))
(define-fun attached_non_final () Int (ite do_rollback 0 attached_non_fwd))
(define-fun attached_ipam_final () Int (ite do_rollback 0 attached_ipam_fwd))

; Name-uniqueness precondition check before renaming old back to originalName:
(define-fun rename_precondition_ok () Bool
  (=> (and do_rollback old_renamed_fwd) (not new_has_orig_name_after_rm)))

(define-fun old_renamed_final () Bool (ite do_rollback false old_renamed_fwd))
(define-fun old_has_orig_name_final () Bool
  (ite (and do_rollback old_renamed_fwd) true old_has_orig_name_fwd))
(define-fun old_running_final () Bool
  (ite (and do_rollback (or old_renamed_fwd old_stopped_fwd)) true old_running_fwd))
(define-fun new_healthy_final () Bool (ite do_rollback false new_healthy_fwd))

; Post-execution safety invariants:
;   SafeNew: new is healthy & running with original name, old is stopped.
;   SafeOld: old is running with original name, not renamed, new removed & not running, 0 leaked attachments.
(define-fun safe_new () Bool
  (and new_healthy_final new_running_after_rm new_has_orig_name_after_rm (not old_running_final)))
(define-fun safe_old () Bool
  (and old_running_final old_has_orig_name_final (not old_renamed_final)
       (not new_exists_after_rm) (not new_running_after_rm)
       (= attached_non_final 0) (= attached_ipam_final 0)))
(define-fun neither_running () Bool
  (and (not old_running_final) (not new_running_after_rm)))
(define-fun split_brain_both_running () Bool
  (and old_running_final new_running_after_rm))

; Refute ANY unsafe outcome or rollback precondition violation.
(assert (or
  (not rename_precondition_ok)
  neither_running
  split_brain_both_running
  (not (or safe_new safe_old))))
""",
        ),
        # 4. Agent update state machine & lease invariants (server.go:1698-1704, 2051-2065; invariants.go).
        (
            "agent_update.state_machine_and_lease_invariants",
            "QF_LIA",
            """
; State encoding:
;   0 = idle (""), 1 = pending, 2 = updating, 3 = restarting, 4 = succeeded, 5 = failed.
(define-fun idle_or_terminal ((st Int)) Bool
  (or (= st 0) (= st 4) (= st 5)))

(define-fun valid_profile_state ((has_upd Bool) (st Int) (lease Int)) Bool
  (and
    (>= st 0) (<= st 5)
    (= has_upd (not (idle_or_terminal st)))
    (=> (idle_or_terminal st) (= lease 0))
    (=> has_upd (>= lease 0))
    (=> (or (= st 2) (= st 3)) (> lease 0))))

(declare-const has_upd Bool)
(declare-const st Int)
(declare-const lease Int)
(declare-const now Int)
(declare-const lease_ttl Int)
(declare-const op Int)

(assert (valid_profile_state has_upd st lease))
(assert (> now 0))
(assert (> lease_ttl 0))
(assert (and (>= op 0) (<= op 6)))

; Transitions:
;   0: admin dispatch (new update instruction -> pending, lease=0)
;   1: agent report updating (if has_upd -> updating, lease=now+lease_ttl)
;   2: agent report restarting (if has_upd -> restarting, lease=now+lease_ttl)
;   3: agent report succeeded (if has_upd -> succeeded, cleared instruction & lease=0)
;   4: agent report failed (if has_upd -> failed, cleared instruction & lease=0)
;   5: updateNodeStats observed target version (if has_upd -> succeeded, lease=0)
;   6: expireStaleAgentUpdateLocked timeout (if has_upd -> failed, lease=0)
(define-fun next_has_upd () Bool
  (ite (= op 0) true
  (ite (not has_upd) has_upd
  (ite (or (= op 1) (= op 2)) true false))))

(define-fun next_st () Int
  (ite (= op 0) 1
  (ite (not has_upd) st
  (ite (= op 1) 2
  (ite (= op 2) 3
  (ite (or (= op 3) (= op 5)) 4 5))))))

(define-fun next_lease () Int
  (ite (= op 0) 0
  (ite (not has_upd) lease
  (ite (or (= op 1) (= op 2)) (+ now lease_ttl) 0))))

(assert (not (valid_profile_state next_has_upd next_st next_lease)))
""",
        ),
        # 5. 64-bit unsigned traffic counter monotonicity & reboot safety (alert_rules.go:1447-1458).
        (
            "traffic_counter.bv64_saturating_monotonic_and_reboot_safety",
            "QF_BV",
            """
(declare-const acc_s (_ BitVec 64))
(declare-const last_s (_ BitVec 64))
(declare-const last_r (_ BitVec 64))
(declare-const sent (_ BitVec 64))
(declare-const recv (_ BitVec 64))
(declare-const prev_up (_ BitVec 64))
(declare-const cur_up (_ BitVec 64))

(define-fun z64 () (_ BitVec 64) #x0000000000000000)
(define-fun max64 () (_ BitVec 64) #xffffffffffffffff)

; alert_rules.go:1447 zero-sample guard
(define-fun zero_guard () Bool
  (and (= sent z64) (= recv z64) (or (bvugt last_s z64) (bvugt last_r z64))))

; alert_rules.go:1453 reboot detection
(define-fun rebooted () Bool
  (or (= prev_up z64) (and (bvugt cur_up z64) (bvult cur_up prev_up))))

; alert_rules.go:1454 delta computation
(define-fun inc_s () (_ BitVec 64)
  (ite (bvuge sent last_s)
       (bvsub sent last_s)
       (ite rebooted sent z64)))

; addUint64Saturating
(define-fun sat_add64 ((a (_ BitVec 64)) (b (_ BitVec 64))) (_ BitVec 64)
  (let ((sum (bvadd a b)))
    (ite (bvult sum a) max64 sum)))

(define-fun acc_s_next () (_ BitVec 64)
  (ite zero_guard acc_s (sat_add64 acc_s inc_s)))

(define-fun last_s_next () (_ BitVec 64)
  (ite zero_guard last_s sent))

; Refute ANY violation of:
;   Law 1: Intra-cycle monotonicity across all 2^64 x 2^64 bit patterns (no wrap-around underflow)
;   Law 2: Spurious non-reboot counter drop adds 0 (never wraps or adds full counter)
;   Law 3: Transient zero-sample guard preserves both acc_s and baseline last_s
(assert (or
  (bvult acc_s_next acc_s)
  (and (not zero_guard) (bvult sent last_s) (not rebooted) (distinct acc_s_next acc_s))
  (and zero_guard (or (distinct acc_s_next acc_s) (distinct last_s_next last_s)))))
""",
        ),
    ]
    return proofs


def main() -> int:
    try:
        z3_bin = find_z3_binary()
    except RuntimeError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2

    ver = subprocess.run([z3_bin, "--version"], text=True, capture_output=True, check=False)
    print(f"Using {z3_bin} ({ver.stdout.strip()})")

    proofs = build_proof_suite()
    failures: List[ProofResult] = []
    for name, logic, smt2 in proofs:
        res = run_z3_unsat_proof(z3_bin, name, logic, smt2)
        if res.status == "unsat":
            print(f"  [PASS] {res.name} ({res.logic}): unsat ({res.elapsed_ms:.1f}ms)")
        else:
            print(f"  [FAIL] {res.name} ({res.logic}): {res.status} ({res.elapsed_ms:.1f}ms)", file=sys.stderr)
            if res.detail:
                print(res.detail, file=sys.stderr)
            failures.append(res)

    if failures:
        print(f"\nFAILED: {len(failures)}/{len(proofs)} Z3 invariant proofs failed.", file=sys.stderr)
        return 1
    print(f"\nALL {len(proofs)}/{len(proofs)} Z3 FORMAL INVARIANT PROOFS PASSED (unsat).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
