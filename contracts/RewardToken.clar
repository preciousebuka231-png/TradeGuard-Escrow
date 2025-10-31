(define-fungible-token tgard u1000000000000)

(define-constant ERR-NOT-AUTHORIZED (err u100))
(define-constant ERR-INSUFFICIENT-BALANCE (err u101))
(define-constant ERR-EXCEEDS-MAX-SUPPLY (err u102))
(define-constant ERR-MINTER-LOCKED (err u103))
(define-constant ERR-BURN-EXCEEDS-BALANCE (err u104))
(define-constant ERR-INVALID-AMOUNT (err u105))
(define-constant ERR-TOKEN-LOCKED (err u106))
(define-constant ERR-OWNER-ONLY (err u107))
(define-constant ERR-MINTER-NOT-SET (err u108))
(define-constant ERR-TRANSFER-FAILED (err u109))
(define-constant ERR-MINT-FAILED (err u110))
(define-constant ERR-BURN-FAILED (err u111))
(define-constant ERR-LOCK-EXPIRED (err u112))
(define-constant ERR-LOCK-NOT-EXPIRED (err u113))
(define-constant ERR-LOCK-OWNER-MISMATCH (err u114))
(define-constant ERR-LOCK-ALREADY-EXISTS (err u115))

(define-data-var token-owner principal tx-sender)
(define-data-var minter principal (as-contract tx-sender))
(define-data-var token-locked bool false)
(define-data-var total-minted uint u0)
(define-data-var max-supply uint u1000000000000)

(define-map token-locks
  principal
  { amount: uint, unlock-height: uint, locked-by: principal })

(define-read-only (get-token-owner)
  (var-get token-owner))

(define-read-only (get-minter)
  (var-get minter))

(define-read-only (get-total-supply)
  (ok (ft-get-supply tgard)))

(define-read-only (get-balance (account principal))
  (ok (ft-get-balance tgard account)))

(define-read-only (get-total-minted)
  (ok (var-get total-minted)))

(define-read-only (get-max-supply)
  (ok (var-get max-supply)))

(define-read-only (is-token-locked)
  (ok (var-get token-locked)))

(define-read-only (get-lock-info (account principal))
  (map-get? token-locks account))

(define-private (is-owner)
  (is-eq tx-sender (var-get token-owner)))

(define-private (is-minter)
  (is-eq tx-sender (var-get minter)))

(define-private (assert-owner)
  (asserts! (is-owner) ERR-OWNER-ONLY))

(define-private (assert-minter)
  (asserts! (is-minter) ERR-NOT-AUTHORIZED))

(define-private (assert-not-locked)
  (asserts! (not (var-get token-locked)) ERR-TOKEN-LOCKED))

(define-private (assert-valid-amount (amount uint))
  (asserts! (> amount u0) ERR-INVALID-AMOUNT))

(define-private (assert-supply-cap (amount uint))
  (asserts! (<= (+ (var-get total-minted) amount) (var-get max-supply)) ERR-EXCEEDS-MAX-SUPPLY))

(define-public (transfer (amount uint) (sender principal) (recipient principal) (memo (optional (buff 34))))
  (let ((balance (ft-get-balance tgard sender)))
    (asserts! (is-eq tx-sender sender) ERR-NOT-AUTHORIZED)
    (asserts! (>= balance amount) ERR-INSUFFICIENT-BALANCE)
    (assert-not-locked)
    (match (ft-transfer? tgard amount sender recipient)
      success (match memo data (print data) (ok success))
      error (err ERR-TRANSFER-FAILED))))

(define-public (mint (amount uint) (recipient principal))
  (begin
    (assert-minter)
    (assert-not-locked)
    (assert-valid-amount amount)
    (assert-supply-cap amount)
    (match (ft-mint? tgard amount recipient)
      success (begin
        (var-set total-minted (+ (var-get total-minted) amount))
        (ok success))
      error (err ERR-MINT-FAILED))))

(define-public (burn (amount uint) (sender principal))
  (begin
    (asserts! (is-eq tx-sender sender) ERR-NOT-AUTHORIZED)
    (asserts! (>= (ft-get-balance tgard sender) amount) ERR-BURN-EXCEEDS-BALANCE)
    (match (ft-burn? tgard amount sender)
      success (ok success)
      error (err ERR-BURN-FAILED))))

(define-public (lock-token (amount uint) (unlock-height uint))
  (let ((sender tx-sender)
        (balance (ft-get-balance tgard sender))
        (existing-lock (map-get? token-locks sender)))
    (asserts! (not (is-some existing-lock)) ERR-LOCK-ALREADY-EXISTS)
    (asserts! (>= balance amount) ERR-INSUFFICIENT-BALANCE)
    (asserts! (> unlock-height block-height) ERR-LOCK-EXPIRED)
    (try! (ft-transfer? tgard amount sender (as-contract tx-sender)))
    (map-set token-locks sender
      { amount: amount, unlock-height: unlock-height, locked-by: sender })
    (ok true)))

(define-public (unlock-token)
  (let ((sender tx-sender)
        (lock-info (unwrap! (map-get? token-locks sender) (err ERR-LOCK-NOT-EXPIRED))))
    (asserts! (is-eq (get locked-by lock-info) sender) ERR-LOCK-OWNER-MISMATCH)
    (asserts! (>= block-height (get unlock-height lock-info)) ERR-LOCK-NOT-EXPIRED)
    (map-delete token-locks sender)
    (as-contract (ft-transfer? tgard (get amount lock-info) tx-sender sender))))

(define-public (transfer-ownership (new-owner principal))
  (begin
    (assert-owner)
    (var-set token-owner new-owner)
    (ok true)))

(define-public (set-minter (new-minter principal))
  (begin
    (assert-owner)
    (asserts! (not (is-eq new-minter (as-contract tx-sender))) ERR-MINTER-LOCKED)
    (var-set minter new-minter)
    (ok true)))

(define-public (lock-token-permanently)
  (begin
    (assert-owner)
    (var-set token-locked true)
    (ok true)))

(define-public (update-max-supply (new-max uint))
  (begin
    (assert-owner)
    (asserts! (>= new-max (var-get total-minted)) ERR-EXCEEDS-MAX-SUPPLY)
    (var-set max-supply new-max)
    (ok true)))

(define-public (rescue-tokens (amount uint) (recipient principal))
  (begin
    (assert-owner)
    (as-contract (ft-transfer? tgard amount tx-sender recipient))))