import {Router} from "express";
import {getListings} from "./listing.controller.js";
const router=Router();router.get("/",getListings);export default router;
