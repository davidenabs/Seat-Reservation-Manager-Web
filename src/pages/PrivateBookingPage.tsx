import { useState, useMemo, useEffect } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useMutation, useQueries, useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { toast } from "sonner";
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  KeyRound,
  Loader2,
  ShieldAlert,
} from "lucide-react";

import api from "@/lib/api-client";
import { ROUTES } from "@/config/route";
import { BookingService } from "@/services/bookingService";
import type { ISeat } from "@/intefaces/seats";

import VirtualNavbar from "@/components/VirtualNavbar";
import Footer from "@/components/Footer";
import ReservationForm from "@/components/ReservationForm";
import TheaterPreview from "@/components/TheaterPreview";
import SingleDaySeatSelection from "@/components/reservation/SingleDaySeatSelection";
import MultiDaySelection from "@/components/reservation/MultiDaySelection";
import { GuestSpotlight } from "@/components/GuestSpotlight";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Calendar as CalendarComponent } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export default function PrivateBookingPage() {
  const { token } = useParams<{ token: string }>();
  const navigate = useNavigate();

  const [currentStep, setCurrentStep] = useState(1);
  const [selectedDate, setSelectedDate] = useState<string>("");
  const [selectedDates, setSelectedDates] = useState<string[]>([]);
  const [selectedSeats, setSelectedSeats] = useState<ISeat[]>([]);
  const [isCalendarOpen, setIsCalendarOpen] = useState(false);

  const {
    data: linkData,
    isLoading: isLoadingLink,
    error: linkError,
  } = useQuery({
    queryKey: ["private-link", token],
    queryFn: async () => {
      const res = await api.get<any>(`/bookings/private-link/${token}`);
      if (!res.success || !res.data) {
        throw new Error(res.message || "Invalid private booking link");
      }
      return res.data;
    },
    enabled: !!token,
    retry: false,
  });

  const effectiveHall = useMemo(() => {
    if (!linkData?.hall) return undefined;
    const isFree = !!linkData.isFree;
    const hasCustom =
      !isFree &&
      ((linkData.customPriceNGN || 0) > 0 || (linkData.customPriceUSD || 0) > 0);
    const effectivePaymentEnabled = isFree
      ? false
      : hasCustom || !!linkData.hall.isPaymentEnabled;
    const effectivePriceNGN = isFree
      ? 0
      : (linkData.customPriceNGN || 0) > 0
        ? linkData.customPriceNGN
        : linkData.hall.paymentPriceNGN || 0;
    const effectivePriceUSD = isFree
      ? 0
      : (linkData.customPriceUSD || 0) > 0
        ? linkData.customPriceUSD
        : linkData.hall.paymentPriceUSD || 0;

    return {
      ...linkData.hall,
      maxSeatsPerUser: linkData.maxSeatsPerUser ?? linkData.hall.maxSeatsPerUser,
      isMultipleDaysBookingEnabled: !!linkData.allowMultipleDays,
      isPaymentEnabled: effectivePaymentEnabled,
      paymentPriceNGN: effectivePriceNGN,
      paymentPriceUSD: effectivePriceUSD,
    };
  }, [linkData]);

  const isMultiple = !!linkData?.allowMultipleDays;

  const allowedDateKeys = useMemo(() => {
    if (!Array.isArray(linkData?.allowedDates)) return [];
    const todayStr = format(new Date(), "yyyy-MM-dd");
    return Array.from(
      new Set<string>(
        linkData.allowedDates
          .map((d: string) => new Date(d).toISOString().split("T")[0])
          .filter((d: string) => d >= todayStr)
      )
    ).sort();
  }, [linkData?.allowedDates]);

  const allowedDateSet = useMemo(() => new Set(allowedDateKeys), [allowedDateKeys]);

  // Pre-select first allowed date
  useEffect(() => {
    if (allowedDateKeys.length > 0) {
      if (!isMultiple && !selectedDate) {
        setSelectedDate(allowedDateKeys[0]);
      } else if (isMultiple && selectedDates.length === 0) {
        setSelectedDates([allowedDateKeys[0]]);
      }
    }
  }, [allowedDateKeys, isMultiple]);

  const isDateDisabled = (date: Date) => {
    const key = format(date, "yyyy-MM-dd");
    return !allowedDateSet.has(key);
  };

  const initialFocusDate = useMemo(() => {
    if (allowedDateKeys.length > 0) {
      const [y, m] = allowedDateKeys[0].split("-").map(Number);
      return new Date(y, m - 1, 1);
    }
    return undefined;
  }, [allowedDateKeys]);

  // Fetch seats for single day
  const {
    data: seatsResponse,
    isLoading: isLoadingSeats,
    error: seatsError,
    refetch: refetchSeats,
  } = useQuery({
    queryKey: ["vip-seats", selectedDate, effectiveHall?._id],
    queryFn: () => BookingService.fetchAvailableSeats(selectedDate, effectiveHall?._id),
    enabled: !isMultiple && !!selectedDate && !!effectiveHall?._id,
  });

  // Fetch seats for multiple days
  const multipleSeatsQueries = useQueries({
    queries: (isMultiple ? selectedDates : []).map((d) => ({
      queryKey: ["vip-seats", d, effectiveHall?._id],
      queryFn: () => BookingService.fetchAvailableSeats(d, effectiveHall?._id),
      enabled: !!d && !!effectiveHall?._id,
      staleTime: 30000,
    })),
  });

  const reservationMutation = useMutation({
    mutationFn: (payload: any) => BookingService.reserveSeat(payload),
    onSuccess: (data: any, variables: any) => {
      if (!data) return;

      if (data.requiresOTP) {
        localStorage.setItem("bookingEmail", variables.email);
        if (data.reservationToken) {
          localStorage.setItem("reservationToken", data.reservationToken);
        }
        toast.success(data.message || "Please verify your email.");
        navigate(ROUTES.VERIFY.replace(":tempId", data.tempId));
        return;
      }

      if (data.requiresPayment || data.paymentLinkNGN || data.paymentLinkUSD) {
        const numDays = isMultiple ? selectedDates.length : 1;
        const unitNGN = effectiveHall?.isPaymentEnabled ? (effectiveHall.paymentPriceNGN || 0) : 0;
        const unitUSD = effectiveHall?.isPaymentEnabled ? (effectiveHall.paymentPriceUSD || 0) : 0;
        const bookingDataWithPrices = {
          ...data,
          priceNGN: data.priceNGN ?? unitNGN * numDays,
          priceUSD: data.priceUSD ?? unitUSD * numDays,
        };
        const serialized = JSON.stringify(bookingDataWithPrices);
        localStorage.setItem("booking_details", serialized);
        sessionStorage.setItem("booking_details", serialized);
        navigate(ROUTES.PAYMENT_OPTIONS);
        return;
      }

      toast.success(data.message || "VIP Reservation successful!");
      const serialized = JSON.stringify(data);
      localStorage.setItem("booking_details", serialized);
      sessionStorage.setItem("booking_details", serialized);
      navigate(ROUTES.BOOKING_SUCCESS);
    },
    onError: (error: any) => {
      toast.error(
        error.response?.data?.message || error.message || "Reservation failed. Please try again."
      );
    },
  });

  const handleSeatClick = (seat: ISeat) => {
    if (!seat.isAvailable) return;
    const isAlready = selectedSeats.some((s) => s.label === seat.label);
    if (isAlready) {
      setSelectedSeats((prev) => prev.filter((s) => s.label !== seat.label));
      return;
    }

    const maxSeats = effectiveHall?.maxSeatsPerUser || 2;
    if (selectedSeats.length >= maxSeats) {
      toast.error(`Maximum ${maxSeats} seat(s) allowed for this private booking`);
      return;
    }
    setSelectedSeats((prev) => [...prev, seat]);
  };

  const handleContinueToDetails = () => {
    if (isMultiple) {
      if (selectedDates.length === 0) {
        toast.error("Please select at least one date");
        return;
      }
    } else {
      if (!selectedDate || selectedSeats.length === 0) {
        toast.error("Please select a date and at least one seat");
        return;
      }
    }
    setCurrentStep(2);
  };

  const handleFormSubmit = (formData: any) => {
    if (!effectiveHall || !token) return;

    const payload: any = {
      hallId: effectiveHall._id,
      privateLinkToken: token,
      ...formData,
    };

    if (isMultiple) {
      payload.eventDates = selectedDates.map((d) => new Date(d).toISOString());
    } else {
      payload.eventDate = new Date(selectedDate).toISOString();
      payload.seatNumbers = selectedSeats.map((s) => s.number);
      payload.seatLabels = selectedSeats.map((s) => s.label);
    }

    reservationMutation.mutate(payload);
  };

  if (isLoadingLink) {
    return (
      <div className="min-h-screen bg-morayo-bg flex flex-col">
        <VirtualNavbar />
        <div className="flex-1 flex items-center justify-center p-8">
          <div className="flex items-center gap-3 text-gray-700">
            <Loader2 className="w-5 h-5 animate-spin text-[#E8593C]" />
            <span>Validating your private VIP booking link...</span>
          </div>
        </div>
        <Footer />
      </div>
    );
  }

  if (linkError || !linkData || !effectiveHall) {
    const errMsg =
      (linkError as any)?.response?.data?.message ||
      (linkError as Error)?.message ||
      "This private booking link is invalid, expired, or has reached its maximum uses.";

    return (
      <div className="min-h-screen bg-morayo-bg flex flex-col">
        <VirtualNavbar />
        <div className="flex-1 flex items-center justify-center p-6">
          <Card className="max-w-md w-full border border-red-100 rounded-2xl shadow-sm p-8 text-center">
            <div className="w-12 h-12 rounded-full bg-red-50 text-red-600 flex items-center justify-center mx-auto mb-4">
              <ShieldAlert className="w-6 h-6" />
            </div>
            <h1 className="text-xl font-serif font-bold text-gray-900 mb-2">
              Private Link Unavailable
            </h1>
            <p className="text-sm text-gray-600 mb-6">{errMsg}</p>
            <Button
              onClick={() => navigate(ROUTES.HOME)}
              className="rounded-full bg-[#E8593C] hover:bg-[#D44A2D] text-white px-6"
            >
              Return Home
            </Button>
          </Card>
        </div>
        <Footer />
      </div>
    );
  }

  const numDays = isMultiple ? selectedDates.length : selectedDate ? 1 : 0;
  const totalNGN = effectiveHall.isPaymentEnabled
    ? (effectiveHall.paymentPriceNGN || 0) * (isMultiple ? numDays : Math.max(selectedSeats.length, 1))
    : 0;

  return (
    <div className="min-h-screen bg-morayo-bg text-morayo-ink antialiased font-sans text-[14px] leading-[1.5] flex flex-col">
      <VirtualNavbar />

      <main className="flex-1 container mx-auto px-4 py-8 max-w-6xl">
        {/* VIP Invite Header Banner */}
        <div className="mb-8 rounded-2xl bg-gradient-to-r from-[#FFF4F0] to-white border border-[#FCD8CF] p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-10 h-10 rounded-full bg-[#E8593C]/10 text-[#E8593C] flex items-center justify-center shrink-0 mt-0.5">
              <KeyRound className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[11px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-[#E8593C] text-white">
                  Private VIP Access
                </span>
                {linkData.label && (
                  <span className="text-xs font-semibold text-gray-700">{linkData.label}</span>
                )}
              </div>
              <h1 className="text-2xl sm:text-3xl font-serif font-bold text-gray-900 mt-1">
                {effectiveHall.name}
              </h1>
              <p className="text-xs text-gray-600 mt-0.5">
                {effectiveHall.address} · Max {effectiveHall.maxSeatsPerUser} seat(s) per booking
              </p>
            </div>
          </div>

          <div className="text-left sm:text-right shrink-0">
            <div className="text-xs text-gray-500">VIP Rate</div>
            <div className="text-lg font-bold text-[#E8593C]">
              {effectiveHall.isPaymentEnabled && (effectiveHall.paymentPriceNGN || 0) > 0
                ? `₦${effectiveHall.paymentPriceNGN.toLocaleString()} / day`
                : "Complimentary (Free)"}
            </div>
          </div>
        </div>

        {/* Stepper */}
        <div className="mb-8">
          <div className="flex items-center justify-center gap-4">
            <div className="flex items-center gap-2">
              <div
                className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-medium ${
                  currentStep >= 1 ? "bg-[#E8593C] text-white" : "bg-gray-200 text-gray-600"
                }`}
              >
                1
              </div>
              <span className={currentStep >= 1 ? "font-medium" : "text-gray-500"}>
                Select Date & Seat(s)
              </span>
            </div>
            <div className={`w-16 h-0.5 ${currentStep >= 2 ? "bg-[#E8593C]" : "bg-gray-200"}`} />
            <div className="flex items-center gap-2">
              <div
                className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-medium ${
                  currentStep >= 2 ? "bg-[#E8593C] text-white" : "bg-gray-200 text-gray-600"
                }`}
              >
                2
              </div>
              <span className={currentStep >= 2 ? "font-medium" : "text-gray-500"}>
                Your Details
              </span>
            </div>
          </div>
        </div>

        {currentStep === 2 && (
          <div className="mb-6">
            <Button
              variant="outline"
              onClick={() => setCurrentStep(1)}
              className="flex items-center gap-2 rounded-full"
            >
              <ChevronLeft className="w-4 h-4" />
              Back to Seat Selection
            </Button>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          <div>
            {currentStep === 1 && (
              <>
                <Card className="border-0 border-t-3 border-t-[#FD690C] shadow-none mb-6">
                  <CardHeader>
                    <CardTitle className="text-[22px] font-SignateGroteskBlack">
                      VIP Schedule
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <Popover open={isCalendarOpen} onOpenChange={setIsCalendarOpen}>
                      <PopoverTrigger asChild>
                        <Button
                          variant="outline"
                          className={cn(
                            "w-full justify-start text-left font-normal rounded-full !border-[#eee] h-11 px-4"
                          )}
                        >
                          <CalendarIcon className="mr-2 h-4 w-4 text-[#E8593C] shrink-0" />
                          <span className="truncate">
                            {isMultiple
                              ? selectedDates.length > 0
                                ? `${selectedDates.length} day(s) selected`
                                : "Select allowed VIP dates"
                              : selectedDate
                                ? format(new Date(`${selectedDate}T12:00:00`), "EEEE, MMMM do, yyyy")
                                : "Select an allowed VIP date"}
                          </span>
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent className="w-auto p-0" align="start">
                        {isMultiple ? (
                          <CalendarComponent
                            mode="multiple"
                            selected={selectedDates.map((d) => new Date(`${d}T12:00:00`))}
                            onSelect={(dates) => {
                              const keys = (dates || []).map((d) => format(d, "yyyy-MM-dd"));
                              setSelectedDates(Array.from(new Set(keys)).sort());
                            }}
                            disabled={isDateDisabled}
                            initialFocus
                            defaultMonth={initialFocusDate}
                          />
                        ) : (
                          <CalendarComponent
                            mode="single"
                            selected={selectedDate ? new Date(`${selectedDate}T12:00:00`) : undefined}
                            onSelect={(date) => {
                              if (date) {
                                setSelectedDate(format(date, "yyyy-MM-dd"));
                                setSelectedSeats([]);
                                setIsCalendarOpen(false);
                              }
                            }}
                            disabled={isDateDisabled}
                            initialFocus
                            defaultMonth={initialFocusDate}
                          />
                        )}
                      </PopoverContent>
                    </Popover>

                    {totalNGN > 0 && numDays > 0 && (
                      <div className="bg-[#FD690C]/10 border border-[#FD690C]/20 rounded-2xl py-3 px-4 flex justify-between items-center">
                        <span className="text-[#FD690C] text-sm font-semibold">
                          Total ({numDays} {numDays === 1 ? "day" : "days"})
                        </span>
                        <span className="text-[#FD690C] text-lg font-bold">
                          ₦{totalNGN.toLocaleString()}
                        </span>
                      </div>
                    )}
                  </CardContent>
                </Card>

                <GuestSpotlight
                  hall={effectiveHall}
                  selectedDates={isMultiple ? selectedDates : selectedDate ? [selectedDate] : []}
                  className="mb-6"
                />

                {(isMultiple ? selectedDates.length > 0 : !!selectedDate) && (
                  <Card>
                    {isMultiple ? (
                      <MultiDaySelection
                        selectedDates={selectedDates}
                        setSelectedDates={setSelectedDates}
                        multipleSeatsQueries={multipleSeatsQueries}
                        activeHall={effectiveHall}
                        onContinue={handleContinueToDetails}
                      />
                    ) : (
                      <SingleDaySeatSelection
                        selectedSeats={selectedSeats}
                        seatsData={seatsResponse}
                        isLoading={isLoadingSeats}
                        error={seatsError}
                        activeHall={effectiveHall}
                        onSeatClick={handleSeatClick}
                        onReserve={handleContinueToDetails}
                        onRetry={refetchSeats}
                      />
                    )}
                  </Card>
                )}
              </>
            )}

            {currentStep === 2 && (
              <ReservationForm
                selectedDate={selectedDate}
                selectedDates={isMultiple ? selectedDates : undefined}
                selectedSeats={selectedSeats}
                validDates={[]}
                hallName={effectiveHall.name}
                onSubmit={handleFormSubmit}
                isSubmitting={reservationMutation.isPending}
              />
            )}
          </div>

          <div>
            <TheaterPreview />
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
