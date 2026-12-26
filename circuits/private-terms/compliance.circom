pragma circom 2.2.0;
include "poseidon.circom";
include "bitify.circom";

// The OZ transfer commits to price*G + blind*H on Grumpkin, whose base
// field is BN254 Fr. Start at 2^64 G and remove it after both sums.
// Require each affine denominator to be invertible, even for a skipped bit.
template Opening() {
    signal input price;
    signal input blind;
    signal input cx;
    signal input cy;
    component amount = Num2Bits(63);
    amount.in <== price;
    component mask = Num2Bits_strict();
    mask.in <== blind;
    var gx = 0x083e7911d835097629f0067531fc15cafd79a89beecb39903f69572c636f4a5a;
    var gy = 0x1a7f5efaad7f315c25a918f30cc8d7333fccab7ad7c90f14de81bcc528f9935d;
    var dx = gx;
    var dy = gy;
    for (var i = 0; i < 64; i++) {
        var m = (3*dx*dx)/(2*dy);
        var tx = m*m - 2*dx;
        dy = m*(dx-tx) - dy;
        dx = tx;
    }
    signal x[319];
    signal y[319];
    signal inv[318];
    signal slope[318];
    signal ax[318];
    signal ay[318];
    x[0] <== dx;
    y[0] <== dy;
    for (var i = 0; i < 318; i++) {
        if (i == 63) {
            gx = 0x054aa86a73cb8a34525e5bbed6e43ba1198e860f5f3950268f71df4591bde402;
            gy = 0x209dcfbf2cfb57f9f6046f44d71ac6faf87254afc7407c04eb621a6287cac126;
        }
        if (i == 317) { gx = dx; gy = -dy; }
        inv[i] <-- 1/(gx-x[i]);
        inv[i]*(gx-x[i]) === 1;
        slope[i] <== (gy-y[i])*inv[i];
        ax[i] <== slope[i]*slope[i]-x[i]-gx;
        ay[i] <== slope[i]*(x[i]-ax[i])-y[i];
        var bit = 1;
        if (i < 63) { bit = amount.out[i]; }
        if (i >= 63 && i < 317) { bit = mask.out[i-63]; }
        x[i+1] <== x[i] + bit*(ax[i]-x[i]);
        y[i+1] <== y[i] + bit*(ay[i]-y[i]);
        var m = (3*gx*gx)/(2*gy);
        var tx = m*m - 2*gx;
        gy = m*(gx-tx)-gy;
        gx = tx;
    }
    x[318] === cx;
    y[318] === cy;
}

template Compliance() {
    signal input terms;
    signal input brief;
    signal input context[2];
    signal input cx;
    signal input cy;
    signal input granted;
    signal input start;
    signal input end;
    signal input campaign;
    signal input recipient;
    signal input salt;
    signal input price;
    signal input blind;
    signal input floor;
    signal input allowed;
    signal input useTime;
    signal input agreement;
    for (var i=0; i<2; i++) {
        _ <== Num2Bits(128)(context[i]);
    }
    _ <== Num2Bits(63)(floor);
    _ <== Num2Bits(63)(floor-1);
    _ <== Num2Bits(63)(price-floor);
    _ <== Num2Bits(64)(start);
    _ <== Num2Bits(64)(end);
    _ <== Num2Bits(64)(useTime);
    _ <== Num2Bits(64)(useTime-start);
    _ <== Num2Bits(64)(end-useTime-1);
    component rights = Num2Bits(10);
    rights.in <== allowed;
    component used = Num2Bits(10);
    used.in <== granted;
    for (var i=0; i<10; i++) {
        used.out[i]*(1-rights.out[i]) === 0;
    }
    signal scope <== Poseidon(3)([campaign,recipient,salt]);
    brief === scope;
    signal digest <== Poseidon(10)([brief,price,floor,allowed,granted,start,end,useTime,agreement,salt]);
    terms === digest;
    component transfer = Opening();
    transfer.price <== price;
    transfer.blind <== blind;
    transfer.cx <== cx;
    transfer.cy <== cy;
}

component main {public [terms,brief,context,cx,cy,granted,start,end]} = Compliance();
