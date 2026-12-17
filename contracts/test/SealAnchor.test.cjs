const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("SealAnchor", () => {
  const ws = ethers.id("workspace-a");
  const root = ethers.id("root-1");
  let c, owner, sealer, other;
  beforeEach(async () => {
    [owner, sealer, other] = await ethers.getSigners();
    c = await (await ethers.getContractFactory("SealAnchor")).deploy();
    await c.registerWorkspace(ws, sealer.address);
  });

  it("lets the registered sealer anchor a root and reads it back", async () => {
    await expect(c.connect(sealer).anchorRoot(ws, 3600, root, 7)).to.emit(c, "RootAnchored").withArgs(ws, 3600, root, 7);
    const [r, n] = await c.getRoot(ws, 3600);
    expect(r).to.equal(root);
    expect(n).to.equal(7);
  });

  it("reverts when a non-sealer anchors", async () => {
    await expect(c.connect(other).anchorRoot(ws, 3600, root, 1)).to.be.revertedWithCustomError(c, "NotSealer");
    await expect(c.connect(owner).anchorRoot(ws, 3600, root, 1)).to.be.revertedWithCustomError(c, "NotSealer");
  });

  it("reverts when the same period is anchored twice", async () => {
    await c.connect(sealer).anchorRoot(ws, 3600, root, 1);
    await expect(c.connect(sealer).anchorRoot(ws, 3600, ethers.id("root-2"), 1)).to.be.revertedWithCustomError(c, "AlreadyAnchored");
  });

  it("only the owner can rotate the sealer, and the old key stops working", async () => {
    await expect(c.connect(other).rotateSealer(ws, other.address)).to.be.revertedWithCustomError(c, "NotOwner");
    await c.connect(owner).rotateSealer(ws, other.address);
    await expect(c.connect(sealer).anchorRoot(ws, 7200, root, 1)).to.be.revertedWithCustomError(c, "NotSealer");
    await c.connect(other).anchorRoot(ws, 7200, root, 1);
  });

  it("refuses a second registration of the same workspace and zero values", async () => {
    await expect(c.connect(other).registerWorkspace(ws, other.address)).to.be.revertedWithCustomError(c, "WorkspaceTaken");
    await expect(c.connect(sealer).anchorRoot(ws, 1, ethers.ZeroHash, 1)).to.be.revertedWithCustomError(c, "ZeroValue");
  });
});
