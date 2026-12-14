<script setup lang="ts">
import { onMounted } from "vue";
import { Provider } from "konsta/vue";
import { storeToRefs } from "pinia";
import { useUiStore } from "@/stores/ui";
import BootGate from "@/app/BootGate.vue";

const ui = useUiStore();
const { dark } = storeToRefs(ui);

onMounted(() => ui.initTheme());
</script>

<template>
  <Provider theme="ios" :dark="dark">
    <BootGate>
      <router-view />
    </BootGate>
  </Provider>
</template>