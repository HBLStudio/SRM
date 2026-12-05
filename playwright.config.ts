import {defineConfig} from '@playwright/test';
export default defineConfig({testDir:'./tests/e2e',fullyParallel:false,workers:1,use:{baseURL:process.env.E2E_BASE_URL??'http://127.0.0.1:4327',channel:process.env.PLAYWRIGHT_CHANNEL??'chrome',headless:true,trace:'retain-on-failure'},reporter:'list',timeout:30000});
