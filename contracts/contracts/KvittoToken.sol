// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Burnable} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Burnable.sol";

/// @title Kvitto (KVIT)
/// @notice Utility token for Kvitto. Fixed supply minted once at deploy; there is no owner,
///         no further minting and no admin function. Holders may burn their own tokens.
contract KvittoToken is ERC20, ERC20Burnable {
    uint256 public constant TOTAL_SUPPLY = 1_000_000_000 ether; // 1,000,000,000 with 18 decimals

    constructor(address recipient) ERC20("Kvitto", "KVIT") {
        require(recipient != address(0), "recipient is zero");
        _mint(recipient, TOTAL_SUPPLY);
    }
}
