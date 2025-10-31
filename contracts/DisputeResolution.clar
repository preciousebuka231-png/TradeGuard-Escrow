;; DisputeResolution.clar

(define-constant ERR-NOT-AUTHORIZED u100)
(define-constant ERR-INVALID-ESCROW-ID u101)
(define-constant ERR-INVALID-VOTE-VALUE u102)
(define-constant ERR-INVALID-VOTING-PERIOD u103)
(define-constant ERR-INVALID-QUORUM u104)
(define-constant ERR-INVALID-RESOLUTION-FEE u105)
(define-constant ERR-DISPUTE-NOT-FOUND u106)
(define-constant ERR-DISPUTE-ALREADY-RESOLVED u107)
(define-constant ERR-VOTING-NOT-STARTED u108)
(define-constant ERR-VOTING-NOT-ENDED u109)
(define-constant ERR-INSUFFICIENT-STAKE u110)
(define-constant ERR-ALREADY-VOTED u111)
(define-constant ERR-INVALID-ARBITRATOR u112)
(define-constant ERR-ESCROW-NOT-DISPUTED u113)
(define-constant ERR-RESOLUTION-FAILED u114)
(define-constant ERR-UNAUTHORIZED-ESCROW u115)

(define-data-var next-dispute-id uint u0)
(define-data-var resolution-fee uint u500)
(define-data-var min-stake-to-vote uint u1000)
(define-data-var default-voting-period uint u720)
(define-data-var quorum-threshold uint u60)
(define-data-var admin principal tx-sender)

(define-map disputes
  uint
  {
    escrow-id: uint,
    escrow-contract: principal,
    initiator: principal,
    reason: (string-utf8 256),
    start-height: uint,
    end-height: uint,
    votes-buyer: uint,
    votes-seller: uint,
    total-stake-buyer: uint,
    total-stake-seller: uint,
    resolved: bool,
    winner: (optional (string-ascii 6)),
    resolution-timestamp: (optional uint)
  }
)

(define-map votes
  { dispute-id: uint, voter: principal }
  { vote-for-buyer: bool, stake: uint }
)

(define-map arbitrators principal bool)

(define-read-only (get-dispute (id uint))
  (map-get? disputes id)
)

(define-read-only (get-vote (dispute-id uint) (voter principal))
  (map-get? votes { dispute-id: dispute-id, voter: voter })
)

(define-read-only (is-arbitrator (user principal))
  (default-to false (map-get? arbitrators user))
)

(define-read-only (get-resolution-fee)
  (ok (var-get resolution-fee))
)

(define-read-only (get-min-stake)
  (ok (var-get min-stake-to-vote))
)

(define-read-only (get-quorum)
  (ok (var-get quorum-threshold))
)

(define-public (set-admin (new-admin principal))
  (begin
    (asserts! (is-eq tx-sender (var-get admin)) (err ERR-NOT-AUTHORIZED))
    (var-set admin new-admin)
    (ok true)
  )
)

(define-public (set-resolution-fee (fee uint))
  (begin
    (asserts! (is-eq tx-sender (var-get admin)) (err ERR-NOT-AUTHORIZED))
    (asserts! (> fee u0) (err ERR-INVALID-RESOLUTION-FEE))
    (var-set resolution-fee fee)
    (ok true)
  )
)

(define-public (set-min-stake (stake uint))
  (begin
    (asserts! (is-eq tx-sender (var-get admin)) (err ERR-NOT-AUTHORIZED))
    (asserts! (> stake u0) (err ERR-INSUFFICIENT-STAKE))
    (var-set min-stake-to-vote stake)
    (ok true)
  )
)

(define-public (set-voting-period (period uint))
  (begin
    (asserts! (is-eq tx-sender (var-get admin)) (err ERR-NOT-AUTHORIZED))
    (asserts! (and (> period u144) (<= period u10080)) (err ERR-INVALID-VOTING-PERIOD))
    (var-set default-voting-period period)
    (ok true)
  )
)

(define-public (set-quorum (threshold uint))
  (begin
    (asserts! (is-eq tx-sender (var-get admin)) (err ERR-NOT-AUTHORIZED))
    (asserts! (and (>= threshold u50) (<= threshold u90)) (err ERR-INVALID-QUORUM))
    (var-set quorum-threshold threshold)
    (ok true)
  )
)

(define-public (register-arbitrator (user principal))
  (begin
    (asserts! (is-eq tx-sender (var-get admin)) (err ERR-NOT-AUTHORIZED))
    (map-set arbitrators user true)
    (ok true)
  )
)

(define-public (unregister-arbitrator (user principal))
  (begin
    (asserts! (is-eq tx-sender (var-get admin)) (err ERR-NOT-AUTHORIZED))
    (map-delete arbitrators user)
    (ok true)
  )
)

(define-public (initiate-dispute
  (escrow-id uint)
  (escrow-contract principal)
  (reason (string-utf8 256))
  (voting-period (optional uint))
)
  (let (
    (dispute-id (var-get next-dispute-id))
    (period (default-to (var-get default-voting-period) voting-period))
    (start-height block-height)
    (end-height (+ start-height period))
  )
    (asserts! (> (len reason) u0) (err ERR-INVALID-UPDATE-PARAM))
    (asserts! (and (> period u144) (<= period u10080)) (err ERR-INVALID-VOTING-PERIOD))
    (try! (contract-call? escrow-contract get-escrow escrow-id))
    (let ((escrow-status (contract-call? escrow-contract get-escrow escrow-id)))
      (asserts! (is-eq (get status escrow-status) "disputed") (err ERR-ESCROW-NOT-DISPUTED))
    )
    (try! (stx-transfer? (var-get resolution-fee) tx-sender (as-contract tx-sender)))
    (map-set disputes dispute-id
      {
        escrow-id: escrow-id,
        escrow-contract: escrow-contract,
        initiator: tx-sender,
        reason: reason,
        start-height: start-height,
        end-height: end-height,
        votes-buyer: u0,
        votes-seller: u0,
        total-stake-buyer: u0,
        total-stake-seller: u0,
        resolved: false,
        winner: none,
        resolution-timestamp: none
      }
    )
    (var-set next-dispute-id (+ dispute-id u1))
    (print { event: "dispute-initiated", id: dispute-id, escrow: escrow-id })
    (ok dispute-id)
  )
)

(define-public (cast-vote
  (dispute-id uint)
  (vote-for-buyer bool)
  (stake-amount uint)
)
  (let (
    (dispute (unwrap! (map-get? disputes dispute-id) (err ERR-DISPUTE-NOT-FOUND)))
    (existing-vote (map-get? votes { dispute-id: dispute-id, voter: tx-sender }))
  )
    (asserts! (not (get resolved dispute)) (err ERR-DISPUTE-ALREADY-RESOLVED))
    (asserts! (>= block-height (get start-height dispute)) (err ERR-VOTING-NOT-STARTED))
    (asserts! (<= block-height (get end-height dispute)) (err ERR-VOTING-NOT-ENDED))
    (asserts! (>= stake-amount (var-get min-stake-to-vote)) (err ERR-INSUFFICIENT-STAKE))
    (asserts! (is-none existing-vote) (err ERR-ALREADY-VOTED))
    (try! (contract-call? .reward-token transfer stake-amount tx-sender (as-contract tx-sender)))
    (map-set votes
      { dispute-id: dispute-id, voter: tx-sender }
      { vote-for-buyer: vote-for-buyer, stake: stake-amount }
    )
    (if vote-for-buyer
      (map-set disputes dispute-id
        (merge dispute
          {
            votes-buyer: (+ (get votes-buyer dispute) u1),
            total-stake-buyer: (+ (get total-stake-buyer dispute) stake-amount)
          }
        )
      )
      (map-set disputes dispute-id
        (merge dispute
          {
            votes-seller: (+ (get votes-seller dispute) u1),
            total-stake-seller: (+ (get total-stake-seller dispute) stake-amount)
          }
        )
      )
    )
    (print { event: "vote-cast", dispute: dispute-id, voter: tx-sender, for-buyer: vote-for-buyer })
    (ok true)
  )
)

(define-public (resolve-dispute (dispute-id uint))
  (let (
    (dispute (unwrap! (map-get? disputes dispute-id) (err ERR-DISPUTE-NOT-FOUND)))
    (total-stake (+ (get total-stake-buyer dispute) (get total-stake-seller dispute)))
    (buyer-percentage (if (> total-stake u0)
                        (/ (* (get total-stake-buyer dispute) u100) total-stake)
                        u0))
    (quorum-met (>= buyer-percentage (var-get quorum-threshold)))
    (winner (if (and quorum-met (> (get total-stake-buyer dispute) (get total-stake-seller dispute)))
              "buyer"
              (if (and quorum-met (> (get total-stake-seller dispute) (get total-stake-buyer dispute)))
                "seller"
                "none")))
  )
    (asserts! (get resolved dispute) (err ERR-DISPUTE-ALREADY-RESOLVED))
    (asserts! (> block-height (get end-height dispute)) (err ERR-VOTING-NOT-ENDED))
    (asserts! (or (is-eq tx-sender (var-get admin)) (is-arbitrator tx-sender)) (err ERR-NOT-AUTHORIZED))
    (map-set disputes dispute-id
      (merge dispute
        {
          resolved: true,
          winner: (some winner),
          resolution-timestamp: (some block-height)
        }
      )
    )
    (match (some winner)
      "buyer" (try! (as-contract (contract-call? (get escrow-contract dispute) release-funds (get escrow-id dispute))))
      "seller" (try! (as-contract (contract-call? (get escrow-contract dispute) release-funds (get escrow-id dispute))))
      "none" (ok true)
    )
    (print { event: "dispute-resolved", id: dispute-id, winner: winner })
    (ok winner)
  )
)

(define-public (emergency-withdraw-stake (dispute-id uint))
  (let (
    (vote (unwrap! (map-get? votes { dispute-id: dispute-id, voter: tx-sender }) (err ERR-INVALID-VOTE-VALUE)))
    (dispute (unwrap! (map-get? disputes dispute-id) (err ERR-DISPUTE-NOT-FOUND)))
  )
    (asserts! (get resolved dispute) (err ERR-DISPUTE-ALREADY-RESOLVED))
    (asserts! (> block-height (+ (get end-height dispute) u144)) (err ERR-VOTING-NOT-ENDED))
    (map-delete votes { dispute-id: dispute-id, voter: tx-sender })
    (as-contract (try! (contract-call? .reward-token transfer (get stake vote) tx-sender tx-sender)))
    (ok true)
  )
)